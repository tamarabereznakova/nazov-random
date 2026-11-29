"use server";

import { Prisma, Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireRole } from "@/lib/auth/guards";
import { allowInsecure } from "@/lib/lms/config";
import { LtiError } from "@/lib/lms/errors";
import { roleMapSchema } from "@/lib/lms/roles";
import { retryFailedGrades, retryGrade, syncRoster } from "@/lib/lms/service";
import { assertSafeUrl } from "@/lib/lms/url-safety";

export interface MoodleFormState {
  error?: string;
  message?: string;
}

const platformSchema = z.object({
  name: z.string().trim().min(1, "Give the platform a name").max(100),
  issuer: z.string().trim().min(1, "Enter the platform ID (issuer)").max(500),
  clientId: z.string().trim().min(1, "Enter the client ID").max(255),
  deploymentId: z.string().trim().min(1, "Enter the deployment ID").max(255),
  authUrl: z.string().trim().min(1, "Enter the authentication request URL").max(1000),
  tokenUrl: z.string().trim().min(1, "Enter the access token URL").max(1000),
  jwksUrl: z.string().trim().min(1, "Enter the public keyset URL").max(1000),
  roleMap: z.string().trim().max(2000),
});

/** Registers a platform this app will accept launches from. Admin only. */
export async function createPlatformAction(
  _prev: MoodleFormState,
  formData: FormData,
): Promise<MoodleFormState> {
  await requireRole(Role.ADMIN);

  const parsed = platformSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const v = parsed.data;

  // The three endpoints are used by this server (or by the browser, for the
  // authorization redirect), so each must pass the same URL safety check that
  // grades and rosters get later.
  try {
    const opts = { allowInsecure: allowInsecure() };
    assertSafeUrl(v.authUrl, { ...opts, what: "authentication request URL" });
    assertSafeUrl(v.tokenUrl, { ...opts, what: "access token URL" });
    assertSafeUrl(v.jwksUrl, { ...opts, what: "public keyset URL" });
    const issuer = new URL(v.issuer);
    if (issuer.protocol !== "https:" && issuer.protocol !== "http:") throw new Error("bad scheme");
  } catch (err) {
    return { error: err instanceof LtiError ? err.message : "The platform ID must be a URL such as https://moodle.example.edu." };
  }

  let roleMapJson: unknown;
  try {
    roleMapJson = JSON.parse(v.roleMap || "{}");
  } catch {
    return { error: "The role map is not valid JSON." };
  }
  const roleMap = roleMapSchema.safeParse(roleMapJson);
  if (!roleMap.success) {
    return { error: 'The role map must look like {"Instructor": "TEACHER"}; each value is STUDENT, TEACHER or ADMIN.' };
  }

  try {
    await prisma.lmsPlatform.create({
      data: {
        name: v.name,
        issuer: v.issuer,
        clientId: v.clientId,
        deploymentId: v.deploymentId,
        authUrl: v.authUrl,
        tokenUrl: v.tokenUrl,
        jwksUrl: v.jwksUrl,
        roleMap: roleMap.data,
        gradePassback: formData.get("gradePassback") === "on",
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: "That platform ID and client ID are already registered." };
    }
    throw err;
  }

  revalidatePath("/admin");
  return { message: `Registered ${v.name}.` };
}

export async function setPlatformEnabledAction(platformId: string, enabled: boolean) {
  await requireRole(Role.ADMIN);
  await prisma.lmsPlatform.update({ where: { id: platformId }, data: { enabled } });
  revalidatePath("/admin");
}

/** Removes the platform and its links. Accounts it created are kept. */
export async function deletePlatformAction(platformId: string) {
  await requireRole(Role.ADMIN);
  await prisma.lmsPlatform.delete({ where: { id: platformId } });
  revalidatePath("/admin");
}

export async function retryGradeAction(syncId: string): Promise<MoodleFormState> {
  await requireRole(Role.ADMIN);
  const outcome = await retryGrade(syncId);
  revalidatePath("/admin");
  return outcome === "sent"
    ? { message: "Grade sent." }
    : { error: outcome === "failed" ? "It failed again; see the reason in the table." : "Nothing to send." };
}

export async function retryAllGradesAction(): Promise<MoodleFormState> {
  await requireRole(Role.ADMIN);
  const out = await retryFailedGrades();
  revalidatePath("/admin");
  return { message: `Sent ${out.sent}, still failing ${out.failed}.` };
}

export async function syncRosterAction(courseId: string): Promise<MoodleFormState> {
  await requireRole(Role.ADMIN);
  try {
    const out = await syncRoster(courseId);
    revalidatePath("/admin");
    return { message: `Read the roster: ${out.enrolled} enrolled, ${out.created} new account(s), ${out.errors} skipped.` };
  } catch (err) {
    return { error: err instanceof LtiError ? err.message : "The roster could not be read." };
  }
}
