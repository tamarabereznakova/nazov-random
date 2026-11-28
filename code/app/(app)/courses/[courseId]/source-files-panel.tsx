"use client";

import { useActionState, useState, useTransition } from "react";
import { Download, Play, Trash2, Upload } from "lucide-react";
import { Badge, Button, Card, ErrorText } from "@/components/ui";
import { formatBytes, formatDate } from "@/lib/utils";
import { SUPPORTED_EXTENSIONS } from "@/lib/ingest/parsers";
import {
  deleteSourceFileAction,
  ingestAllPendingAction,
  ingestSourceFileAction,
  uploadSourceFilesAction,
  type UploadState,
} from "./sources-actions";

interface FileRow {
  id: string;
  originalName: string;
  sizeBytes: number;
  status: string;
  error: string | null;
  createdAt: string;
}

const STATUS_TONE: Record<string, "neutral" | "green" | "amber" | "red" | "blue"> = {
  UPLOADED: "neutral",
  PARSING: "blue",
  PARSED: "green",
  FAILED: "red",
};

export function SourceFilesPanel({
  courseId,
  canTeach,
  files,
}: {
  courseId: string;
  canTeach: boolean;
  files: FileRow[];
}) {
  const [state, formAction, uploading] = useActionState<UploadState, FormData>(
    uploadSourceFilesAction.bind(null, courseId),
    {},
  );
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const pendingCount = files.filter(
    (f) => f.status === "UPLOADED" || f.status === "FAILED",
  ).length;

  return (
    <section>
      <h2 className="mb-4 text-lg font-medium">Source material</h2>

      {canTeach && (
        <Card className="mb-4">
          <form action={formAction} className="space-y-3">
            <input
              type="file"
              name="files"
              multiple
              accept={SUPPORTED_EXTENSIONS.join(",")}
              className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-neutral-900 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white dark:file:bg-white dark:file:text-neutral-900"
            />
            <p className="text-xs text-neutral-500">
              {SUPPORTED_EXTENSIONS.join(", ")} · up to 20 MB each
            </p>
            <ErrorText>{state.error}</ErrorText>
            {state.uploaded != null && state.uploaded > 0 && (
              <p className="text-sm text-emerald-600">
                Uploaded {state.uploaded} file(s). Run Process to index them.
              </p>
            )}
            <Button type="submit" disabled={uploading} className="w-full">
              <Upload className="h-4 w-4" />
              {uploading ? "Uploading…" : "Upload"}
            </Button>
          </form>
        </Card>
      )}

      {canTeach && pendingCount > 0 && (
        <Button
          variant="secondary"
          className="mb-4 w-full"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await ingestAllPendingAction(courseId);
              setNotice(result.error ?? result.message ?? null);
            })
          }
        >
          <Play className="h-4 w-4" />
          {pending ? "Processing…" : `Process ${pendingCount} pending file(s)`}
        </Button>
      )}

      {notice && <p className="mb-3 text-sm text-neutral-600">{notice}</p>}

      {files.length === 0 ? (
        <Card>
          <p className="text-sm text-neutral-500">No files uploaded yet.</p>
        </Card>
      ) : (
        <div className="space-y-2">
          {files.map((file) => (
            <Card key={file.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{file.originalName}</p>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    {formatBytes(file.sizeBytes)} · {formatDate(file.createdAt)}
                  </p>
                </div>
                <Badge tone={STATUS_TONE[file.status] ?? "neutral"}>
                  {file.status.toLowerCase()}
                </Badge>
              </div>

              {file.error && (
                <p className="mt-2 rounded bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                  {file.error}
                </p>
              )}

              <div className="mt-3 flex items-center gap-3 text-xs">
                <a
                  href={`/api/sources/${file.id}/download`}
                  className="inline-flex items-center gap-1 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </a>

                {canTeach && (
                  <>
                    <button
                      disabled={busyId === file.id}
                      onClick={() =>
                        startTransition(async () => {
                          setBusyId(file.id);
                          const result = await ingestSourceFileAction(file.id);
                          setNotice(result.error ?? result.message ?? null);
                          setBusyId(null);
                        })
                      }
                      className="inline-flex items-center gap-1 text-neutral-500 hover:text-neutral-900 disabled:opacity-50 dark:hover:text-neutral-100"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {busyId === file.id
                        ? "Processing…"
                        : file.status === "PARSED"
                          ? "Re-process"
                          : "Process"}
                    </button>

                    <button
                      onClick={() => {
                        if (!confirm(`Delete ${file.originalName} and its knowledge data?`))
                          return;
                        startTransition(() => deleteSourceFileAction(file.id));
                      }}
                      className="inline-flex items-center gap-1 text-neutral-500 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
