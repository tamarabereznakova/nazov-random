import { z } from "zod";
import { LtiError } from "./errors";
import { ltiRoleNames } from "./roles";

const NS = "https://purl.imsglobal.org/spec";

/** The claim names an LTI 1.3 launch token uses. */
export const CLAIM = {
  messageType: `${NS}/lti/claim/message_type`,
  version: `${NS}/lti/claim/version`,
  deploymentId: `${NS}/lti/claim/deployment_id`,
  resourceLink: `${NS}/lti/claim/resource_link`,
  roles: `${NS}/lti/claim/roles`,
  context: `${NS}/lti/claim/context`,
  custom: `${NS}/lti/claim/custom`,
  ags: `${NS}/lti-ags/claim/endpoint`,
  nrps: `${NS}/lti-nrps/claim/namesroleservice`,
} as const;

export const AGS_SCOPE = {
  score: `${NS}/lti-ags/scope/score`,
} as const;

export const NRPS_SCOPE = `${NS}/lti-nrps/scope/contextmembership.readonly`;

const str = (max = 255) => z.string().min(1).max(max);

const launchSchema = z
  .object({
    sub: str(),
    name: z.string().max(255).optional(),
    given_name: z.string().max(255).optional(),
    family_name: z.string().max(255).optional(),
    [CLAIM.messageType]: z.string(),
    [CLAIM.version]: z.string(),
    [CLAIM.deploymentId]: str(),
    [CLAIM.resourceLink]: z.object({ id: str() }).passthrough(),
    [CLAIM.roles]: z.array(z.string().max(500)).max(50),
    [CLAIM.context]: z
      .object({
        id: str(),
        label: z.string().max(255).optional(),
        title: z.string().max(255).optional(),
      })
      .passthrough()
      .optional(),
    [CLAIM.custom]: z.record(z.string(), z.unknown()).optional(),
    [CLAIM.ags]: z
      .object({
        scope: z.array(z.string()).optional(),
        lineitems: z.string().max(2000).optional(),
        lineitem: z.string().max(2000).optional(),
      })
      .passthrough()
      .optional(),
    [CLAIM.nrps]: z
      .object({ context_memberships_url: z.string().max(2000) })
      .passthrough()
      .optional(),
  })
  .passthrough();

/** A launch, reduced to exactly what this app uses. */
export interface LaunchClaims {
  /** The platform's stable id for the person. */
  sub: string;
  name: string | null;
  roleNames: string[];
  resourceLinkId: string;
  context: { id: string; label: string | null; title: string | null } | null;
  /** Custom parameters, string values only. */
  custom: Record<string, string>;
  ags: { lineItemUrl: string | null; scopes: string[] } | null;
  membershipsUrl: string | null;
}

/**
 * Validates a launch payload whose SIGNATURE HAS ALREADY BEEN VERIFIED, and
 * checks it is the kind of launch this tool handles. Throws LtiError with a
 * message fit to show a person.
 */
export function parseLaunchClaims(
  payload: unknown,
  expected: { deploymentId: string },
): LaunchClaims {
  const parsed = launchSchema.safeParse(payload);
  if (!parsed.success) {
    throw new LtiError(
      "bad_claims",
      "The launch is missing information this tool needs. Ask your Moodle administrator to check the tool configuration.",
    );
  }
  const p = parsed.data;

  if (p[CLAIM.messageType] !== "LtiResourceLinkRequest") {
    throw new LtiError(
      "unsupported",
      "This tool opens from a Moodle activity link. Deep-linking and other launch types are not supported.",
    );
  }
  if (p[CLAIM.version] !== "1.3.0") {
    throw new LtiError("unsupported", "Only LTI version 1.3.0 is supported.");
  }
  if (p[CLAIM.deploymentId] !== expected.deploymentId) {
    throw new LtiError(
      "bad_claims",
      "This launch comes from a different deployment than the one registered for this platform.",
    );
  }

  const custom: Record<string, string> = {};
  for (const [key, value] of Object.entries(p[CLAIM.custom] ?? {})) {
    if (typeof value === "string") custom[key] = value;
  }

  const ags = p[CLAIM.ags];
  const context = p[CLAIM.context];
  const nrps = p[CLAIM.nrps];
  const name =
    p.name?.trim() || [p.given_name, p.family_name].filter(Boolean).join(" ").trim() || null;

  return {
    sub: p.sub,
    name,
    roleNames: ltiRoleNames(p[CLAIM.roles]),
    resourceLinkId: p[CLAIM.resourceLink].id,
    context: context
      ? { id: context.id, label: context.label ?? null, title: context.title ?? null }
      : null,
    custom,
    ags: ags ? { lineItemUrl: ags.lineitem ?? null, scopes: ags.scope ?? [] } : null,
    membershipsUrl: nrps?.context_memberships_url ?? null,
  };
}
