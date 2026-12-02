// Per-user "credentials changed at" marker. A claim of an unconfirmed address, a password change
// or an MFA state change revokes sessions and tokens, but short-lived HMAC tokens (MFA preauth,
// setup, challenge) and logins that were already running before that moment would survive it.
// Everything that started before the marker is refused.
//
// The stamp comes from the pod clock and is compared with issue times taken on other pods. An NTP
// offset (milliseconds) can let a token from that window through in one direction; a shared clock
// only helps once every issue-time source moves with it.

import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import type { Redis } from "ioredis";

const EPOCH_KEY_PREFIX = "kumiko:auth:credentials-epoch:";
// Above the longest login-flow token TTL; after that no token that predates the marker is valid anyway.
const EPOCH_TTL_SECONDS = 24 * 3600;
const CLAIM_SEPARATOR = ":";

function epochKey(userId: string): string {
  return `${EPOCH_KEY_PREFIX}${userId}`;
}

// A claim stamps the epoch twice (in the transaction and after the commit), and the second stamp
// refuses every login that read the old state meanwhile, the claiming request's own tokens
// included. Those tokens carry the claimId instead, which only the claiming request knows.
const claimIdsByRequest = new WeakMap<HandlerContext, string>();

export function beginClaim(ctx: HandlerContext): string {
  const claimId = generateId();
  claimIdsByRequest.set(ctx, claimId);
  return claimId;
}

export function claimIdOfRequest(ctx: HandlerContext): string | undefined {
  return claimIdsByRequest.get(ctx);
}

export async function markCredentialsChanged(
  redis: Redis,
  userId: string,
  now: number = Date.now(),
  claimId?: string,
): Promise<void> {
  const value = claimId === undefined ? String(now) : `${now}${CLAIM_SEPARATOR}${claimId}`;
  await redis.set(epochKey(userId), value, "EX", EPOCH_TTL_SECONDS);
}

// Returns once the clock has moved past the stamped millisecond, so whatever the caller issues next
// (its own login, its own setup token) starts strictly after the marker and is not refused by it.
export async function markCredentialsChangedAndSettle(
  redis: Redis,
  userId: string,
  claimId?: string,
): Promise<void> {
  const stampedAt = Date.now();
  await markCredentialsChanged(redis, userId, stampedAt, claimId);
  while (Date.now() <= stampedAt) await new Promise((resolve) => setTimeout(resolve, 1));
}

// `sinceMs` is when the token was issued or the login began; anything not newer than the marker is
// refused, unless it carries the claimId the marker was written with.
export async function credentialsChangedSince(
  redis: Redis | undefined,
  userId: string,
  sinceMs: number,
  claimId?: string,
): Promise<boolean> {
  if (redis === undefined) return false;
  const stored = await redis.get(epochKey(userId));
  if (stored === null) return false;
  const [stamp, storedClaimId] = stored.split(CLAIM_SEPARATOR);
  const changedAtMs = Number(stamp);
  if (!Number.isFinite(changedAtMs)) return false;
  if (claimId !== undefined && claimId === storedClaimId) return false;
  return sinceMs <= changedAtMs;
}
