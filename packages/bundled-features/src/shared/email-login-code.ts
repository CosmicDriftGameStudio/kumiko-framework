// Short-lived 6-digit codes sent by mail (code login, e-mail MFA, app-owned
// logins). Redis-only, hash-only: a leaked Redis dump carries no usable code.
//
// Why a requestId instead of looking the code up globally: 6 digits are only
// 10^6 values, so two live codes would collide and a global lookup would let
// a guesser hit anybody's code. The requestId (128 random bits) names exactly
// one issued code; the user presents requestId + code, so guessing is bounded
// to maxAttempts per code, not per keyspace.
//
// Why Lua for verify: the attempt counter and the compare must be one atomic
// step. With separate GET / INCR / DEL calls, parallel guesses would all read
// the counter below the limit and overshoot maxAttempts.
//
// Public subpath export (./shared/email-login-code in package.json): apps
// with their own login import it directly.

import { createHash, randomBytes, randomInt } from "node:crypto";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Redis } from "ioredis";

export const EMAIL_LOGIN_CODE_TTL_SECONDS = 600;
export const EMAIL_LOGIN_CODE_MAX_ATTEMPTS = 5;

// Subject of a code issued for an address without an account: the code is real to Redis (same work,
// same timing) but never names a user, so no verify can turn it into a login.
export const LOGIN_CODE_DECOY_SUBJECT = "decoy";

const KEY_PREFIX = "kumiko:auth:email-code:";
const PURPOSE_PATTERN = /^[a-z0-9-]+$/;
const CODE_PATTERN = /^\d{6}$/;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const CODE_SPACE = 1_000_000;
const REQUEST_ID_BYTES = 16;

export type EmailLoginCodeIssued = {
  readonly requestId: string;
  readonly code: string;
  readonly expiresAt: Temporal.Instant;
};

export type EmailLoginCodeVerifyResult =
  | { readonly ok: true; readonly subject: string }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "expired";
      // Set on a wrong code for an issued request, so callers can count misses per account.
      readonly subject?: string;
    };

// KEYS[1] = code key; ARGV[1] = presented hash, ARGV[2] = max attempts.
// Returns {"ok", subject} | {"invalid", subject} | {"expired"}.
const VERIFY_SCRIPT = `
local stored = redis.call('HMGET', KEYS[1], 'codeHash', 'subject')
if not stored[1] then return {'expired'} end
local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
local maxAttempts = tonumber(ARGV[2])
if attempts > maxAttempts then
  redis.call('DEL', KEYS[1])
  return {'expired'}
end
if stored[1] == ARGV[1] then
  redis.call('DEL', KEYS[1])
  return {'ok', stored[2]}
end
if attempts >= maxAttempts then redis.call('DEL', KEYS[1]) end
return {'invalid', stored[2]}
`;

function newRequestId(): string {
  return randomBytes(REQUEST_ID_BYTES).toString("base64url");
}

function hashCode(requestId: string, code: string): string {
  return createHash("sha256").update(`${requestId}:${code}`).digest("hex");
}

// A requestId for an address that has no account: same shape as a real one,
// nothing written, so verify answers "expired" like for a lapsed code.
export function decoyRequestId(): string {
  return newRequestId();
}

function isVerifyReply(reply: unknown): reply is [string, string?] {
  return Array.isArray(reply) && typeof reply[0] === "string";
}

export function createEmailLoginCodeStore(opts: {
  readonly purpose: string;
  readonly ttlSeconds?: number;
  readonly maxAttempts?: number;
}) {
  if (!PURPOSE_PATTERN.test(opts.purpose)) {
    throw new Error(`email-login-code: purpose "${opts.purpose}" must match ${PURPOSE_PATTERN}`);
  }
  const ttlSeconds = opts.ttlSeconds ?? EMAIL_LOGIN_CODE_TTL_SECONDS;
  const maxAttempts = opts.maxAttempts ?? EMAIL_LOGIN_CODE_MAX_ATTEMPTS;

  function key(requestId: string): string {
    return `${KEY_PREFIX}${opts.purpose}:${requestId}`;
  }

  async function issue(redis: Redis, subject: string): Promise<EmailLoginCodeIssued> {
    const requestId = newRequestId();
    const code = randomInt(0, CODE_SPACE).toString().padStart(6, "0");
    const results = await redis
      .multi()
      .hset(key(requestId), { codeHash: hashCode(requestId, code), subject, attempts: 0 })
      .expire(key(requestId), ttlSeconds)
      .exec();
    if (results === null || results.some(([error]) => error !== null)) {
      throw new Error("email-login-code: could not store the code");
    }
    return { requestId, code, expiresAt: Temporal.Now.instant().add({ seconds: ttlSeconds }) };
  }

  async function verify(
    redis: Redis,
    requestId: string,
    code: string,
    // Lets the caller tighten the guess cap for a subject (an account under attack) once the stored request names it.
    verifyOptions: { readonly maxAttemptsFor?: (subject: string) => Promise<number> } = {},
  ): Promise<EmailLoginCodeVerifyResult> {
    const normalized = code.replace(/\s+/g, "");
    if (!CODE_PATTERN.test(normalized) || !REQUEST_ID_PATTERN.test(requestId)) {
      return { ok: false, reason: "invalid" };
    }
    const { maxAttemptsFor } = verifyOptions;
    const storedSubject =
      maxAttemptsFor === undefined ? null : await redis.hget(key(requestId), "subject");
    const attemptCap =
      storedSubject === null || maxAttemptsFor === undefined
        ? maxAttempts
        : await maxAttemptsFor(storedSubject);
    const reply: unknown = await redis.eval(
      VERIFY_SCRIPT,
      1,
      key(requestId),
      hashCode(requestId, normalized),
      String(attemptCap),
    );
    if (!isVerifyReply(reply)) throw new Error("email-login-code: unexpected verify reply");
    if (reply[0] === "ok" && reply[1] !== undefined) return { ok: true, subject: reply[1] };
    if (reply[0] === "invalid") {
      return reply[1] === undefined
        ? { ok: false, reason: "invalid" }
        : { ok: false, reason: "invalid", subject: reply[1] };
    }
    return { ok: false, reason: "expired" };
  }

  async function revoke(redis: Redis, requestId: string): Promise<void> {
    await redis.del(key(requestId));
  }

  return { issue, verify, revoke };
}
