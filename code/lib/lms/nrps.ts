import { z } from "zod";
import { NRPS_SCOPE } from "./claims";
import { getAccessToken, type HttpDeps, type PlatformAuth } from "./ags";
import { LtiError } from "./errors";
import type { ToolSigningKey } from "./jwt";
import { ltiRoleNames } from "./roles";
import { assertSafeUrl } from "./url-safety";

/**
 * LTI Names and Role Provisioning: reading a course's roster from the platform.
 */

export interface RosterMember {
  /** The platform's id for the person. */
  moodleUserId: string;
  roleNames: string[];
  name: string | null;
}

const memberSchema = z
  .object({
    user_id: z.string().min(1).max(255),
    roles: z.array(z.string().max(500)).max(50).default([]),
    name: z.string().max(255).optional(),
    given_name: z.string().max(255).optional(),
    family_name: z.string().max(255).optional(),
    status: z.string().optional(),
  })
  .passthrough();

const containerSchema = z.object({ members: z.array(memberSchema) });

const MAX_PAGES = 20;
const MAX_MEMBERS = 5_000;

/** The URL in a `Link: <…>; rel="next"` header, if there is one. */
export function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const m = /<([^>]+)>\s*;\s*rel="?next"?/i.exec(part);
    if (m) return m[1];
  }
  return null;
}

/**
 * Every active member of a course. Follows pagination, but only to URLs on the
 * SAME origin as the first one: a hostile platform must not be able to walk this
 * server across to some other host through a `next` link. Capped in pages and
 * members so a runaway response cannot exhaust memory.
 */
export async function fetchRoster(
  opts: { platform: PlatformAuth; membershipsUrl: string; key: ToolSigningKey },
  deps: HttpDeps,
): Promise<RosterMember[]> {
  const first = assertSafeUrl(opts.membershipsUrl, {
    allowInsecure: deps.allowInsecure,
    what: "roster URL",
  });
  const token = await getAccessToken(
    { platform: opts.platform, scopes: [NRPS_SCOPE], key: opts.key },
    deps,
  );

  const members: RosterMember[] = [];
  let url: URL | null = first;

  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res: Response = await (deps.fetchImpl ?? fetch)(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.ims.lti-nrps.v2.membershipcontainer+json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }).catch((err) => {
      throw new LtiError("delivery", "The platform could not be reached to read the roster.", 502, err);
    });
    if (!res.ok) {
      throw new LtiError("delivery", `The platform refused the roster request (HTTP ${res.status}).`, 502);
    }

    const parsed = containerSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      throw new LtiError("delivery", "The platform's roster response was not understood.", 502);
    }

    for (const m of parsed.data.members) {
      if (m.status && m.status.toLowerCase() === "inactive") continue;
      members.push({
        moodleUserId: m.user_id,
        roleNames: ltiRoleNames(m.roles),
        name: m.name?.trim() || [m.given_name, m.family_name].filter(Boolean).join(" ").trim() || null,
      });
      if (members.length >= MAX_MEMBERS) return members;
    }

    const next = nextLink(res.headers.get("link"));
    url = null;
    if (next) {
      const candidate = assertSafeUrl(new URL(next, first).href, {
        allowInsecure: deps.allowInsecure,
        what: "roster page URL",
      });
      if (candidate.origin !== first.origin) {
        throw new LtiError("unsafe_url", "The platform's roster pointed at a different host.", 502);
      }
      url = candidate;
    }
  }
  return members;
}
