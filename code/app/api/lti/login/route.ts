import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireMoodleEnabled, toolOrigin, toolUrls } from "@/lib/lms/config";
import { LtiError } from "@/lib/lms/errors";
import { STATE_COOKIE, errorPage, stateCookieOptions } from "@/lib/lms/http";
import { createLaunchState } from "@/lib/lms/state";

export const dynamic = "force-dynamic";

/**
 * Step 1 of an LTI 1.3 launch: OIDC login initiation.
 *
 * Moodle sends the browser here first, naming itself (`iss`). This app finds the
 * platform it registered under that name, records a fresh single-use state and
 * nonce, binds the state to this browser with a cookie, and sends the browser to
 * the platform's authorization endpoint. The platform answers by posting a signed
 * token to /api/lti/launch.
 */
type Params = { get(name: string): unknown };

const text = (value: unknown, max = 2000): string | null =>
  typeof value === "string" && value.length > 0 && value.length <= max ? value : null;

async function initiate(request: Request, params: Params): Promise<Response> {
  try {
    requireMoodleEnabled();

    const iss = text(params.get("iss"));
    const loginHint = text(params.get("login_hint"));
    if (!iss || !loginHint) {
      throw new LtiError("bad_request", "The login request from Moodle is incomplete.", 400);
    }
    const clientId = text(params.get("client_id"));
    const deploymentId = text(params.get("lti_deployment_id"));
    const messageHint = text(params.get("lti_message_hint"));

    const matches = await prisma.lmsPlatform.findMany({
      where: { issuer: iss, enabled: true, ...(clientId ? { clientId } : {}) },
    });
    if (matches.length === 0) {
      throw new LtiError(
        "unknown_platform",
        "This Moodle site is not registered with this app. Ask an administrator to register it.",
        403,
      );
    }
    if (matches.length > 1) {
      throw new LtiError("bad_request", "More than one registration matches; Moodle must send its client id.", 400);
    }
    const platform = matches[0];
    if (deploymentId && deploymentId !== platform.deploymentId) {
      throw new LtiError("bad_request", "This deployment is not registered for that Moodle site.", 400);
    }

    const origin = toolOrigin(request.url);
    const { state, nonce } = await createLaunchState(platform.id);

    const auth = new URL(platform.authUrl);
    auth.searchParams.set("scope", "openid");
    auth.searchParams.set("response_type", "id_token");
    auth.searchParams.set("response_mode", "form_post");
    auth.searchParams.set("prompt", "none");
    auth.searchParams.set("client_id", platform.clientId);
    auth.searchParams.set("redirect_uri", toolUrls(origin).launch);
    auth.searchParams.set("login_hint", loginHint);
    if (messageHint) auth.searchParams.set("lti_message_hint", messageHint);
    auth.searchParams.set("state", state);
    auth.searchParams.set("nonce", nonce);

    const response = NextResponse.redirect(auth, 302);
    response.cookies.set(STATE_COOKIE, state, stateCookieOptions(origin));
    return response;
  } catch (err) {
    return errorPage(err);
  }
}

export const GET = (request: Request) => initiate(request, new URL(request.url).searchParams);

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  return initiate(request, form ?? new URLSearchParams());
}
