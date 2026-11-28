"use server";

import { createHash } from "node:crypto";
import { SourceFileStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireCourseAccess } from "@/lib/auth/guards";
import { buildStorageKey, storage } from "@/lib/storage";
import { isSupportedUpload, SUPPORTED_EXTENSIONS } from "@/lib/ingest/parsers";
import { runIngest } from "@/lib/ingest/pipeline";

export interface UploadState {
  error?: string;
  uploaded?: number;
}

const MAX_BYTES = 20 * 1024 * 1024;

/**
 * Stores the raw bytes in the input data database. Deliberately does NOT run
 * the AI pipeline — ingestion is a separate, re-runnable step.
 */
export async function uploadSourceFilesAction(
  courseId: string,
  _prev: UploadState,
  formData: FormData,
): Promise<UploadState> {
  const { user } = await requireCourseAccess(courseId, "teach");

  const files = formData.getAll("files").filter((f): f is File => f instanceof File);
  if (files.length === 0) return { error: "Choose at least one file" };

  let uploaded = 0;
  for (const file of files) {
    if (file.size === 0) continue;
    if (file.size > MAX_BYTES) {
      return { error: `${file.name} is larger than 20 MB` };
    }
    if (!isSupportedUpload(file.type, file.name)) {
      return {
        error: `${file.name} is not a supported type (${SUPPORTED_EXTENSIONS.join(", ")})`,
      };
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const checksum = createHash("sha256").update(bytes).digest("hex");

    // same bytes already in this course — skip rather than duplicate
    const existing = await prisma.sourceFile.findUnique({
      where: { courseId_checksum: { courseId, checksum } },
    });
    if (existing) continue;

    const record = await prisma.sourceFile.create({
      data: {
        courseId,
        uploaderId: user.id,
        originalName: file.name,
        mimeType: file.type || "application/octet-stream",
        sizeBytes: bytes.byteLength,
        checksum,
        storageKey: "pending",
        status: SourceFileStatus.UPLOADED,
      },
    });

    const key = buildStorageKey(courseId, record.id, file.name);
    try {
      await storage().put(key, bytes, record.mimeType);
    } catch (err) {
      // never leave a row pointing at bytes that were not written
      await prisma.sourceFile.delete({ where: { id: record.id } });
      throw err;
    }

    await prisma.sourceFile.update({
      where: { id: record.id },
      data: { storageKey: key },
    });
    uploaded++;
  }

  revalidatePath(`/courses/${courseId}`);
  return { uploaded };
}

export async function deleteSourceFileAction(sourceFileId: string) {
  const file = await prisma.sourceFile.findUniqueOrThrow({
    where: { id: sourceFileId },
    select: { id: true, courseId: true, storageKey: true },
  });
  await requireCourseAccess(file.courseId, "teach");

  await storage().delete(file.storageKey);
  await prisma.sourceFile.delete({ where: { id: file.id } });

  revalidatePath(`/courses/${file.courseId}`);
}

export interface IngestState {
  error?: string;
  message?: string;
}

/**
 * Runs the parse → chunk → embed → extract pipeline for one file.
 * Idempotent, so this doubles as "re-process with the current pipeline".
 */
export async function ingestSourceFileAction(
  sourceFileId: string,
  _prev?: IngestState,
): Promise<IngestState> {
  const file = await prisma.sourceFile.findUniqueOrThrow({
    where: { id: sourceFileId },
    select: { courseId: true },
  });
  await requireCourseAccess(file.courseId, "teach");

  try {
    const result = await runIngest(sourceFileId);
    revalidatePath(`/courses/${file.courseId}`);
    return {
      message: `Indexed ${result.chunkCount} chunks and ${result.conceptCount} concepts.`,
    };
  } catch (err) {
    revalidatePath(`/courses/${file.courseId}`);
    return { error: err instanceof Error ? err.message : "Ingestion failed" };
  }
}

/** Ingests every file in the course that has not been processed yet. */
export async function ingestAllPendingAction(courseId: string): Promise<IngestState> {
  await requireCourseAccess(courseId, "teach");

  const pending = await prisma.sourceFile.findMany({
    where: {
      courseId,
      status: { in: [SourceFileStatus.UPLOADED, SourceFileStatus.FAILED] },
    },
    select: { id: true },
  });

  let ok = 0;
  const failures: string[] = [];
  for (const { id } of pending) {
    try {
      await runIngest(id);
      ok++;
    } catch (err) {
      failures.push(err instanceof Error ? err.message : String(err));
    }
  }

  revalidatePath(`/courses/${courseId}`);
  return {
    message: `Processed ${ok} file(s).`,
    error: failures.length ? `${failures.length} failed: ${failures[0]}` : undefined,
  };
}
