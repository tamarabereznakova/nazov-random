import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ForbiddenError, UnauthenticatedError, requireCourseAccess } from "@/lib/auth/guards";
import { storage } from "@/lib/storage";

/** Streams the raw uploaded bytes back. Access is checked per course — file
 *  ids are never treated as unguessable secrets. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ sourceFileId: string }> },
) {
  const { sourceFileId } = await params;

  try {
    const file = await prisma.sourceFile.findUnique({
      where: { id: sourceFileId },
      select: {
        courseId: true,
        storageKey: true,
        originalName: true,
        mimeType: true,
      },
    });
    if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });

    await requireCourseAccess(file.courseId, "view");

    const bytes = await storage().get(file.storageKey);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": file.mimeType,
        "Content-Disposition": `attachment; filename="${encodeURIComponent(file.originalName)}"`,
      },
    });
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
