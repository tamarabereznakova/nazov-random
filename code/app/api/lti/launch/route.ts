import { cookies } from "next/headers";
import { signIn } from "@/lib/auth/config";
import { prisma } from "@/lib/db";
import { safeEqual } from "@/lib/lms/crypto";
import { requireMoodleEnabled } from "@/lib/lms/config";
import { LtiError } from "@/lib/lms/errors";
import { STATE_COOKIE, errorPage } from "@/lib/lms/http";
import { handleLaunch } from "@/lib/lms/service";
import { consumeLaunchState } from "@/lib/lms/state";
import { mintLoginTicket } from "@/lib/lms/ticket";

export const dynamic = "force-dynamic";

/**
 * Step 2 of an LTI 1.3 launch: the platform posts a signed token here.
 *
 * Nothing about the person is believed until, in order: the request carries the
 * cookie set by /api/lti/login and it matches the posted state (so the launch was
 * started in THIS browser, which blocks login-CSRF); the state is claimed exactly
 * once; the token's signature, issuer, audience, age and nonce check out; and the
 * LTI claims are the right kind. Only then is an account provisioned and a
 * one-time ticket handed to Auth.js to start a normal session.
 */
const field = (form: FormData | null, name: string): string | null => {
  const value = form?.get(name);
  return typeof value === "string" && value.length > 0 && value.length <= 20_000 ? value : null;
};

const FRAME_MESSAGE =
  "This tool cannot sign you in inside a frame. In Moodle, edit the activity and set the launch container to “New window”.";

const STATE_MESSAGE =
  "Your login expired, or was started in a different browser window. Open the activity from Moodle again.";

export async function POST(request: Request) {
  let ticket!: string;
  let redirectTo!: string;

  try {
    requireMoodleEnabled();

    // A frame cannot hold the session cookie on most browsers, so the sign-in
    // would appear to succeed and then silently fail. Say so instead.
    if (request.headers.get("sec-fetch-dest") === "iframe") {
      throw new LtiError("unsupported", FRAME_MESSAGE, 400);
    }

    const form = await request.formData().catch(() => null);
    const idToken = field(form, "id_token");
    const state = field(form, "state");
    if (!idToken || !state) {
      throw new LtiError("bad_request", "The launch from Moodle is incomplete.", 400);
    }

    const jar = await cookies();
    const cookieState = jar.get(STATE_COOKIE)?.value;
    if (!cookieState || !safeEqual(cookieState, state)) {
      throw new LtiError("bad_state", STATE_MESSAGE, 400);
    }
    const launch = await consumeLaunchState(state);
    if (!launch) throw new LtiError("bad_state", STATE_MESSAGE, 400);

    const platform = await prisma.lmsPlatform.findUnique({ where: { id: launch.platformId } });
    if (!platform || !platform.enabled) {
      throw new LtiError("unknown_platform", "This Moodle site is not registered with this app.", 403);
    }

    const outcome = await handleLaunch({
      platform,
      idToken,
      expectedNonceHash: launch.nonceHash,
    });
    ticket = await mintLoginTicket(outcome.userId, outcome.redirectTo);
    redirectTo = outcome.redirectTo;
  } catch (err) {
    const response = errorPage(err);
    response.headers.append(
      "Set-Cookie",
      `${STATE_COOKIE}=; Path=/api/lti; Max-Age=0; HttpOnly`,
    );
    return response;
  }

  (await cookies()).delete({ name: STATE_COOKIE, path: "/api/lti" });

  // Outside the try on purpose: signing in ends by THROWING a redirect, and a
  // catch around it would swallow the redirect and report a failure.
  await signIn("lti", { ticket, redirectTo });
  return new Response(null, { status: 204 });
}
