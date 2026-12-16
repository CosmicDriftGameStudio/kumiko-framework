// Redis store for a requested address change that the new mailbox has not confirmed yet. One entry
// per user, so a newer request replaces the older one. Only sha256(token) is stored.
//
// Lives in shared/ because revokeAllUserCredentials (auth-foundation) must delete it: a change
// requested from a stolen session must not survive the owner's password change.

import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import type { Redis } from "ioredis";
import * as z from "zod";

const KEY_PREFIX = "email-change:by-user:";

const StoredEmailChange = z.object({
  tokenHash: z.string(),
  newEmail: z.email(),
  // Digest of the address at request time: any other change of the address voids the link.
  currentAddressDigest: z.string(),
  // Checked against the app clock; the Redis TTL is only the cleanup.
  expiresAtMs: z.number(),
});

export type PendingEmailChange = {
  readonly userId: string;
  readonly newEmail: string;
  readonly currentAddressDigest: string;
  readonly expiresAtMs: number;
};

const DELETE_IF_EQUAL =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0";

function pendingKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

/** Stores the change and returns the token for the link mailed to the new address. */
export async function storePendingEmailChange(
  redis: Redis,
  change: PendingEmailChange,
  ttlSeconds: number,
): Promise<string> {
  const { userId, ...rest } = change;
  const token = generateToken();
  const stored: z.infer<typeof StoredEmailChange> = {
    ...rest,
    tokenHash: hashOpaqueTokenSync(token),
  };
  await redis.set(pendingKey(userId), JSON.stringify(stored), "EX", ttlSeconds);
  return token;
}

function parseStored(raw: string): z.infer<typeof StoredEmailChange> | null {
  try {
    const parsed = StoredEmailChange.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Returns the user's pending change once for the right, unexpired token; every other call gets null. */
export async function consumePendingEmailChange(
  redis: Redis,
  userId: string,
  token: string,
  nowMs: number,
): Promise<PendingEmailChange | null> {
  const key = pendingKey(userId);
  const raw = await redis.get(key);
  const stored = raw === null ? null : parseStored(raw);
  if (raw === null || stored === null) return null;
  if (hashOpaqueTokenSync(token) !== stored.tokenHash) return null;
  if ((await redis.eval(DELETE_IF_EQUAL, 1, key, raw)) !== 1) return null;
  if (nowMs >= stored.expiresAtMs) return null;
  const { tokenHash: _, ...change } = stored;
  return { userId, ...change };
}

export async function deletePendingEmailChange(redis: Redis, userId: string): Promise<void> {
  await redis.del(pendingKey(userId));
}
