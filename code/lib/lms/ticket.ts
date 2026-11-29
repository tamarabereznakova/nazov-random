import { prisma } from "@/lib/db";
import { hashToken, randomToken } from "./crypto";
import { LtiError } from "./errors";
import { isInternalPath } from "./redirect";

/**
 * One-time login tickets.
 *
 * Signing a person in is the job of Auth.js. After a launch has been fully
 * verified, the launch route mints a ticket and hands it to a dedicated Auth.js
 * provider, which exchanges it for a normal session. The ticket is what makes
 * that provider safe to exist: it cannot be used to sign in unless this server
 * minted the ticket (only after verification), it is stored as a hash, it is
 * valid for a minute, and it works once.
 */
const TICKET_TTL_MS = 60_000;

export async function mintLoginTicket(
  userId: string,
  redirectTo: string,
  now: Date = new Date(),
): Promise<string> {
  if (!isInternalPath(redirectTo)) {
    throw new LtiError("bad_request", "Refusing to redirect outside the app.", 400);
  }
  await prisma.lmsTicket.deleteMany({
    where: { expiresAt: { lt: new Date(now.getTime() - 60_000) } },
  });

  const token = randomToken();
  await prisma.lmsTicket.create({
    data: {
      tokenHash: hashToken(token),
      userId,
      redirectTo,
      expiresAt: new Date(now.getTime() + TICKET_TTL_MS),
    },
  });
  return token;
}

/**
 * Exchanges a ticket for the user, once. Claimed with a single conditional
 * update so that two requests presenting the same ticket cannot both win.
 */
export async function consumeLoginTicket(
  token: string,
  now: Date = new Date(),
): Promise<{ id: string; email: string; name: string | null; role: "STUDENT" | "TEACHER" | "ADMIN" } | null> {
  const tokenHash = hashToken(token);
  const claimed = await prisma.lmsTicket.updateMany({
    where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return null;

  const ticket = await prisma.lmsTicket.findUnique({
    where: { tokenHash },
    select: { user: { select: { id: true, email: true, name: true, role: true } } },
  });
  return ticket?.user ?? null;
}
