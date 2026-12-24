// Redis store for the passwordless login link. Only sha256(token) is ever a key or value, so a
// Redis dump or MONITOR trace never carries a usable link. At most one live link per user and
// slot: a new one deletes the previous one of the same slot. Consuming is one atomic GETDEL,
// which makes a link single-use even when two requests race.
//
// The expiry is also stored in the value and checked against the app clock by the consumer: the
// Redis TTL is the cleanup, the stored instant is the rule, so tests can move the clock.
//
// Lives in shared/ because revokeAllUserCredentials (auth-foundation) must delete a user's links:
// the credentials epoch marker expires after a day, a link lives for days.

import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import type { Redis } from "ioredis";
import * as z from "zod";

const TOKEN_PREFIX = "login-link:by-token:";
const USER_PREFIX = "login-link:by-user:";
const TRACE_PREFIX = "login-link:trace:";
const REVOKED_PREFIX = "login-link:revoked-at:";

// A link's trace outlives the link so a visitor holding a used or expired link can still be told
// "ask for a new one" instead of meeting an unknown token. It carries the same grant, never the token.
const TRACE_GRACE_SECONDS = 14 * 24 * 60 * 60;

// A revoke cannot find the traces of earlier, replaced links (the index only knows the current
// one), so it leaves a per-user stamp instead; it must outlive every trace: link TTL (capped at
// 90 days by the issuing handler) plus the 14-day grace.
const REVOKED_STAMP_SECONDS = 400 * 24 * 60 * 60;

// "issued": an app handed the link out itself. "mailed": the link went to the account's own
// mailbox, which proves the mailbox (an unconfirmed account is then claimed, as with a sign-in code).
export type LoginLinkSource = "issued" | "mailed";
// A redeem-on-open link has its own slot: a redirect must not kill a link already sitting in a mail.
const SLOTS = ["issued", "mailed", "redeem-on-open"] as const;
type LoginLinkSlot = (typeof SLOTS)[number];

const StoredLoginLink = z.object({
  userId: z.uuid(),
  source: z.enum(["issued", "mailed"]),
  expiresAtMs: z.number(),
  // Wall clock, like the credentials epoch it is compared with; not the app clock behind expiresAtMs.
  issuedAtMs: z.number(),
  // Mailed links only: digest of the normalized address the link was requested for. At redemption
  // it is compared with the decrypted current address (never the raw column, which is ciphertext
  // under an active KMS), so an address change kills the link and an unrelated row update does not.
  recipientDigest: z.string().optional(),
  // Issued links only: the landing page redeems without a click. Kept here, never in the URL.
  redeemOnOpen: z.boolean().optional(),
});

export type LoginLinkGrant = z.infer<typeof StoredLoginLink>;

/** Digest of a normalized address, for binding a mailed link to its recipient. */
export function recipientDigestOf(normalizedEmail: string): string {
  return hashOpaqueTokenSync(`login-link-recipient:${normalizedEmail}`);
}

function tokenKey(tokenHash: string): string {
  return `${TOKEN_PREFIX}${tokenHash}`;
}

// One index per slot, so a link a user asks for never replaces one the app handed out.
function userKey(userId: string, slot: LoginLinkSlot): string {
  return `${USER_PREFIX}${slot}:${userId}`;
}

function slotOf(grant: LoginLinkGrant): LoginLinkSlot {
  return grant.redeemOnOpen ? "redeem-on-open" : grant.source;
}

function traceKey(tokenHash: string): string {
  return `${TRACE_PREFIX}${tokenHash}`;
}

// Deletes the index entry only while it still points at this token; a newer link may have taken it.
const DELETE_IF_EQUAL =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0";

// Returns the hash the index pointed at before; the caller deletes that token with a normal command
// so the client's keyPrefix applies (a script must not touch keys it did not declare).
const STORE_LINK = `
redis.call('set', KEYS[1], ARGV[1], 'EX', ARGV[2])
redis.call('set', KEYS[3], ARGV[1], 'EX', ARGV[4])
return redis.call('set', KEYS[2], ARGV[3], 'EX', ARGV[2], 'GET')`;

export async function storeLoginLink(
  redis: Redis,
  args: { token: string; grant: LoginLinkGrant; ttlSeconds: number },
): Promise<void> {
  const tokenHash = hashOpaqueTokenSync(args.token);
  // One script: token first, then the index swap. A concurrent revoke (which reads the index)
  // therefore either sees the new link and kills it, or runs before the store, and two concurrent
  // stores each remove the other's token.
  const previousHash = await redis.eval(
    STORE_LINK,
    3,
    tokenKey(tokenHash),
    userKey(args.grant.userId, slotOf(args.grant)),
    traceKey(tokenHash),
    JSON.stringify(args.grant),
    String(args.ttlSeconds),
    tokenHash,
    String(args.ttlSeconds + TRACE_GRACE_SECONDS),
  );
  if (typeof previousHash === "string") await redis.del(tokenKey(previousHash));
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
  await redis.eval(DELETE_IF_EQUAL, 1, userKey(grant.userId, slotOf(grant)), tokenHash);
  if (nowMs >= grant.expiresAtMs) return null;
  return grant;
}

export type PeekedLoginLink =
  | { readonly state: "live"; readonly grant: LoginLinkGrant }
  // Used, expired or replaced: the link is dead but was real.
  | { readonly state: "ended"; readonly grant: LoginLinkGrant }
  | { readonly state: "unknown" };

function parseGrant(raw: string | null): LoginLinkGrant | null {
  if (raw === null) return null;
  try {
    const parsed = StoredLoginLink.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Reads a link without consuming it, so a page can describe the link before anyone clicks. */
export async function peekLoginLink(
  redis: Redis,
  token: string,
  nowMs: number,
): Promise<PeekedLoginLink> {
  const tokenHash = hashOpaqueTokenSync(token);
  const live = parseGrant(await redis.get(tokenKey(tokenHash)));
  if (live !== null) {
    return nowMs >= live.expiresAtMs
      ? { state: "ended", grant: live }
      : { state: "live", grant: live };
  }
  const traced = parseGrant(await redis.get(traceKey(tokenHash)));
  return traced === null ? { state: "unknown" } : { state: "ended", grant: traced };
}

/** Kills every live link of a user, whichever slot. Called when the user's credentials are revoked. */
export async function deleteLoginLinksOfUser(redis: Redis, userId: string): Promise<void> {
  for (const slot of SLOTS) {
    const key = userKey(userId, slot);
    const hash = await redis.getdel(key);
    if (hash !== null) await redis.del(tokenKey(hash), traceKey(hash));
  }
  await redis.set(`${REVOKED_PREFIX}${userId}`, String(Date.now()), "EX", REVOKED_STAMP_SECONDS);
}

/** True when the user's links were revoked at or after the moment this link was issued. */
export async function loginLinksRevokedSince(
  redis: Redis,
  userId: string,
  issuedAtMs: number,
): Promise<boolean> {
  const stamp = Number(await redis.get(`${REVOKED_PREFIX}${userId}`));
  return Number.isFinite(stamp) && stamp > 0 && issuedAtMs <= stamp;
}
