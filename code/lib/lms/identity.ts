import { hashToken } from "./crypto";
import { roleMapSchema, type RoleMap } from "./roles";

/**
 * The pure parts of turning a launch into accounts. No database.
 */

/**
 * The email for an account created from a launch.
 *
 * It is derived from the platform and the platform's own user id, and is NEVER
 * the email the platform reports. A platform user can set their email to
 * anything, so using it would let them pick `admin@…` and either collide with or
 * take over a real account. The `.invalid` top-level domain is reserved and can
 * never receive mail or be registered, and the account has no password, so it can
 * only ever be entered through a verified launch.
 */
export function syntheticEmail(platformId: string, moodleUserId: string): string {
  return `lti-${hashToken(`${platformId}\u0000${moodleUserId}`).slice(0, 24)}@lti.invalid`;
}

/**
 * The role map stored on a platform. A map that fails validation (edited by hand,
 * or from an older version) must not silently become MORE privileged, so the
 * fallback is the empty map: every launch then maps to the least-privileged role.
 */
export function parseRoleMap(stored: unknown): { map: RoleMap; valid: boolean } {
  const parsed = roleMapSchema.safeParse(stored);
  return parsed.success ? { map: parsed.data, valid: true } : { map: {}, valid: false };
}

const MODULE_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** The module a placement should open, from the `module` custom parameter. */
export function customModuleId(custom: Record<string, string>): string | null {
  const raw = custom.module?.trim();
  return raw && MODULE_ID.test(raw) ? raw : null;
}
