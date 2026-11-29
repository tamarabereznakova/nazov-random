import { prisma } from "@/lib/db";
import { hashToken, randomToken } from "./crypto";

/**
 * The state and nonce of one login in progress.
 *
 *  - `state` ties the platform's answer to the login we started (and, with the
 *    browser cookie set by the login route, to the BROWSER that started it).
 *  - `nonce` is echoed back inside the signed token, so a token captured from
 *    one login cannot be replayed into another.
 *
 * Both are stored only as hashes, are single-use, and expire after ten minutes.
 */
const STATE_TTL_MS = 10 * 60_000;

export async function createLaunchState(
  platformId: string,
  now: Date = new Date(),
): Promise<{ state: string; nonce: string }> {
  // keeps the table small without needing a scheduler
  await prisma.lmsLaunch.deleteMany({
    where: { expiresAt: { lt: new Date(now.getTime() - 60_000) } },
  });

  const state = randomToken();
  const nonce = randomToken();
  await prisma.lmsLaunch.create({
    data: {
      platformId,
      stateHash: hashToken(state),
      nonceHash: hashToken(nonce),
      expiresAt: new Date(now.getTime() + STATE_TTL_MS),
    },
  });
  return { state, nonce };
}

/**
 * Claims a login exactly once. The check and the marking are ONE conditional
 * update, so two simultaneous replays of the same state cannot both succeed.
 * Returns null for an unknown, expired or already-used state.
 */
export async function consumeLaunchState(
  state: string,
  now: Date = new Date(),
): Promise<{ platformId: string; nonceHash: string } | null> {
  const stateHash = hashToken(state);
  const claimed = await prisma.lmsLaunch.updateMany({
    where: { stateHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return null;

  return prisma.lmsLaunch.findUnique({
    where: { stateHash },
    select: { platformId: true, nonceHash: true },
  });
}
