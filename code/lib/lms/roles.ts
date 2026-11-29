import { z } from "zod";

/**
 * Turning LTI role URIs into roles in this app.
 *
 * Pure (plain strings in, plain strings out, no Prisma) so every rule is unit
 * tested. The roles that reach here come from a launch token whose signature has
 * already been verified; they are never taken from a form or a query string.
 */

export type PlatformRole = "STUDENT" | "TEACHER" | "ADMIN";
export type CourseRoleName = "STUDENT" | "TEACHER";

/** LTI role name (e.g. "Instructor") -> the role it becomes here. */
export type RoleMap = Record<string, PlatformRole>;

/** As specified for the module: Instructor, Learner and Administrator. */
export const DEFAULT_ROLE_MAP: RoleMap = {
  Instructor: "TEACHER",
  Learner: "STUDENT",
  Administrator: "ADMIN",
};

export const roleMapSchema = z
  .record(z.string().min(1).max(60), z.enum(["STUDENT", "TEACHER", "ADMIN"]))
  .refine((m) => Object.keys(m).length <= 20, "At most 20 roles can be mapped");

const RANK: Record<PlatformRole, number> = { STUDENT: 0, TEACHER: 1, ADMIN: 2 };

/**
 * The role names in a list of LTI role URIs.
 *
 *   http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor          -> Instructor
 *   http://purl.imsglobal.org/vocab/lis/v2/institution/person#Administrator -> Administrator
 *   http://purl.imsglobal.org/vocab/lis/v2/membership/Instructor#TeachingAssistant
 *                                                -> TeachingAssistant AND Instructor
 *   urn:lti:role:ims/lis/Instructor                                       -> Instructor
 *
 * A sub-role also yields its principal role, so a teaching assistant is matched
 * by a map that only names Instructor.
 */
export function ltiRoleNames(uris: readonly string[]): string[] {
  const names = new Set<string>();
  for (const raw of uris) {
    const uri = raw.trim();
    if (!uri) continue;
    const hash = uri.indexOf("#");
    if (hash >= 0) {
      const fragment = uri.slice(hash + 1);
      if (fragment) names.add(fragment);
      const principal = /\/membership\/([A-Za-z]+)$/.exec(uri.slice(0, hash));
      if (principal) names.add(principal[1]);
    } else {
      const last = uri.split("/").pop();
      if (last) names.add(last);
    }
  }
  return [...names];
}

/**
 * The most privileged mapped role among the names, or STUDENT when none match.
 * An unknown role never grants anything: least privilege is the default.
 */
export function mapPlatformRole(names: readonly string[], map: RoleMap): PlatformRole {
  let best: PlatformRole = "STUDENT";
  for (const name of names) {
    // own-property check: a role named "constructor" or "__proto__" must not
    // reach inherited members of the map object
    if (!Object.hasOwn(map, name)) continue;
    const mapped = map[name];
    if (RANK[mapped] > RANK[best]) best = mapped;
  }
  return best;
}

/** Teaching rights in the course: anyone mapped to TEACHER or above. */
export function mapCourseRole(names: readonly string[], map: RoleMap): CourseRoleName {
  return mapPlatformRole(names, map) === "STUDENT" ? "STUDENT" : "TEACHER";
}
