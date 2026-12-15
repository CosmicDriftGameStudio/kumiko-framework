// Redis store for the passwordless login link. Only sha256(token) is ever a key or value, so a
// Redis dump or MONITOR trace never carries a usable link. At most one live link per user: a new
// one deletes the previous one. Consuming is one atomic GETDEL, which makes a link single-use even
// when two requests race.
//
// The expiry is also stored in the value and checked against the app clock by the consumer: the
// Redis TTL is the cleanup, the stored instant is the rule, so tests can move the clock.

import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import type { Redis } from "ioredis";
import * as z from "zod";

const TOKEN_PREFIX = "login-link:by-token:";
const USER_PREFIX = "login-link:by-user:";

// "issued": an app handed the link out itself. "mailed": the link went to the account's own
// mailbox, which proves the mailbox (an unconfirmed account is then claimed, as with a sign-in code).
export type LoginLinkSource = "issued" | "mailed";

const StoredLoginLink = z.object({
  userId: z.uuid(),
  source: z.enum(["issued", "mailed"]),
  expiresAtMs: z.number(),
});

export type LoginLinkGrant = z.infer<typeof StoredLoginLink>;

function tokenKey(tokenHash: string): string {
  return `${TOKEN_PREFIX}${tokenHash}`;
}

function userKey(userId: string): string {
  return `${USER_PREFIX}${userId}`;
}

export async function storeLoginLink(
  redis: Redis,
  args: { token: string; grant: LoginLinkGrant; ttlSeconds: number },
): Promise<void> {
  const tokenHash = hashOpaqueTokenSync(args.token);
  const previousHash = await redis.get(userKey(args.grant.userId));
  if (previousHash !== null) await redis.del(tokenKey(previousHash));
  await Promise.all([
    redis.set(tokenKey(tokenHash), JSON.stringify(args.grant), "EX", args.ttlSeconds),
    redis.set(userKey(args.grant.userId), tokenHash, "EX", args.ttlSeconds),
  ]);
}

/** Consumes the token: a valid, unexpired link is returned once, every later call gets null. */
export async function consumeLoginLink(
  redis: Redis,
  token: string,
  nowMs: number,
): Promise<LoginLinkGrant | null> {
  const tokenHash = hashOpaqueTokenSync(token);
  const raw = await redis.getdel(tokenKey(tokenHash));
  if (raw === null) return null;
  let parsed: z.ZodSafeParseResult<LoginLinkGrant>;
  try {
    parsed = StoredLoginLink.safeParse(JSON.parse(raw));
  } catch {
    return null;
  }
  if (!parsed.success) return null;
  const grant = parsed.data;
  if (nowMs >= grant.expiresAtMs) return null;
  if ((await redis.get(userKey(grant.userId))) === tokenHash)
    await redis.del(userKey(grant.userId));
  return grant;
}
