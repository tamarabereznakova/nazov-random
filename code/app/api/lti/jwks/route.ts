import { requireMoodleEnabled } from "@/lib/lms/config";
import { errorPage } from "@/lib/lms/http";
import { getPublicJwks } from "@/lib/lms/keys";

export const dynamic = "force-dynamic";

/**
 * This tool's PUBLIC keys. The platform fetches them to verify the signed
 * assertions this app sends (to get permission to post grades). Public keys only:
 * the private half never leaves the database.
 */
export async function GET() {
  try {
    requireMoodleEnabled();
    return Response.json(await getPublicJwks(), {
      headers: { "Cache-Control": "public, max-age=300" },
    });
  } catch (err) {
    return errorPage(err);
  }
}
