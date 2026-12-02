// Per-user "credentials changed at" marker. A claim of an unconfirmed address, a password change
// or an MFA state change revokes sessions and tokens, but short-lived HMAC tokens (MFA preauth,
// setup, challenge) and logins that were already running before that moment would survive it.
// Everything that started before the marker is refused.

import type { Redis } from "ioredis";

const EPOCH_KEY_PREFIX = "kumiko:auth:credentials-epoch:";
// Above the longest login-flow token TTL; after that no token that predates the marker is valid anyway.
const EPOCH_TTL_SECONDS = 24 * 3600;

function epochKey(userId: string): string {
  return `${EPOCH_KEY_PREFIX}${userId}`;
}

export async function markCredentialsChanged(
  redis: Redis,
  userId: string,
  now: number = Date.now(),
): Promise<void> {
  await redis.set(epochKey(userId), String(now), "EX", EPOCH_TTL_SECONDS);
}

// `sinceMs` is when the token was issued or the login began; anything strictly older than the marker is refused.
export async function credentialsChangedSince(
  redis: Redis | undefined,
  userId: string,
  sinceMs: number,
): Promise<boolean> {
  if (redis === undefined) return false;
  const stored = await redis.get(epochKey(userId));
  if (stored === null) return false;
  const changedAtMs = Number(stored);
  return Number.isFinite(changedAtMs) && sinceMs < changedAtMs;
}
