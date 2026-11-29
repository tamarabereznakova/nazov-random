import type { LmsPlatform } from "@prisma/client";
import { env } from "@/lib/env";
import { parseLaunchClaims } from "./claims";
import { allowInsecure } from "./config";
import { hashToken, safeEqual } from "./crypto";
import { LtiError } from "./errors";
import { UNVERIFIED_MESSAGE, remoteKeyResolver, verifyLaunchToken, type KeyResolver } from "./jwt";
import { getToolKey } from "./keys";
import { postScore } from "./ags";
import { fetchRoster, type RosterMember } from "./nrps";
import { provisionFromLaunch, type ProvisionResult } from "./provision";
import {
  ltiRoleNames,
  mapCourseRole,
  mapPlatformRole,
  type CourseRoleName,
  type PlatformRole,
  type RoleMap,
} from "./roles";

/**
 * The seam between this app and a learning platform.
 *
 * Moodle is the only platform today, and it speaks LTI 1.3, which Canvas and
 * Blackboard also speak. The interface is what the rest of the app depends on, so
 * a platform with different quirks, or a stand-in for development, can be swapped
 * in without touching the launch route, the grade outbox or the admin page.
 */

export interface LaunchInput {
  platform: LmsPlatform;
  idToken: string;
  /** Hash of the nonce generated for THIS login (stored when it started). */
  expectedNonceHash: string;
  /** For tests: use these keys instead of fetching the platform's key set. */
  keyResolver?: KeyResolver;
}

export interface GradeRequest {
  platform: LmsPlatform;
  lineItemUrl: string;
  moodleUserId: string;
  /** 0-100. */
  score: number;
  earnedAt: Date;
}

export interface LmsAdapter {
  readonly name: string;
  /** Verify a launch and provision the account, course and enrolment. */
  launch(input: LaunchInput): Promise<ProvisionResult>;
  /** The roles a person gets here from the roles the platform reported. */
  mapRoles(
    roleUris: string[],
    roleMap: RoleMap,
  ): { platformRole: PlatformRole; courseRole: CourseRoleName };
  /** Everyone enrolled in a platform course. */
  syncRoster(platform: LmsPlatform, membershipsUrl: string): Promise<RosterMember[]>;
  /** Send one score to the platform's gradebook. Throws LtiError on failure. */
  passbackGrade(request: GradeRequest): Promise<void>;
}

const httpDeps = () => ({ allowInsecure: allowInsecure() });

export const lti13Adapter: LmsAdapter = {
  name: "lti13",

  async launch({ platform, idToken, expectedNonceHash, keyResolver }) {
    const payload = await verifyLaunchToken({
      idToken,
      issuer: platform.issuer,
      clientId: platform.clientId,
      keyResolver: keyResolver ?? remoteKeyResolver(platform.jwksUrl, allowInsecure()),
    });

    // The nonce binds this token to the login WE started. A token captured from
    // some other login (or replayed) carries a different one. Same message as any
    // other verification failure, so it cannot be told apart.
    const nonce = typeof payload.nonce === "string" ? payload.nonce : "";
    if (!safeEqual(hashToken(nonce), expectedNonceHash)) {
      throw new LtiError("bad_token", UNVERIFIED_MESSAGE, 401, new Error("nonce mismatch"));
    }

    const claims = parseLaunchClaims(payload, { deploymentId: platform.deploymentId });
    return provisionFromLaunch(platform, claims);
  },

  mapRoles: (roleUris, roleMap) => {
    // accepts raw URIs, as the platform sends them
    const names = ltiRoleNames(roleUris);
    return { platformRole: mapPlatformRole(names, roleMap), courseRole: mapCourseRole(names, roleMap) };
  },

  async syncRoster(platform, membershipsUrl) {
    return fetchRoster(
      {
        platform: { clientId: platform.clientId, tokenUrl: platform.tokenUrl },
        membershipsUrl,
        key: await getToolKey(),
      },
      httpDeps(),
    );
  },

  async passbackGrade({ platform, lineItemUrl, moodleUserId, score, earnedAt }) {
    await postScore(
      {
        platform: { clientId: platform.clientId, tokenUrl: platform.tokenUrl },
        lineItemUrl,
        moodleUserId,
        score,
        earnedAt,
        key: await getToolKey(),
      },
      httpDeps(),
    );
  },
};

/**
 * A stand-in for development without a platform: grades are written to the log
 * instead of being sent. It cannot sign anyone in, deliberately. A launch that
 * skipped verification would be a back door, and the fake platform in
 * scripts/lti-sim-platform.ts exercises the real verification instead.
 */
export const loggingAdapter: LmsAdapter = {
  name: "log",
  async launch() {
    throw new LtiError(
      "unsupported",
      "Launches are disabled while MOODLE_ADAPTER=log. Use the real adapter with scripts/lti-sim-platform.ts to try a launch.",
      400,
    );
  },
  mapRoles: lti13Adapter.mapRoles,
  async syncRoster() {
    return [];
  },
  async passbackGrade({ platform, moodleUserId, score, lineItemUrl }) {
    console.info(
      `[moodle:log] would send ${score} for user ${moodleUserId} to ${lineItemUrl} on "${platform.name}"`,
    );
  },
};

export function getAdapter(): LmsAdapter {
  return env.MOODLE_ADAPTER === "log" ? loggingAdapter : lti13Adapter;
}
