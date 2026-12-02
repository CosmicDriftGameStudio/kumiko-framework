import type { Redis } from "ioredis";
import { createEmailLoginCodeStore, createLockoutCounter } from "../shared/index.ts";

export const loginCodeStore = createEmailLoginCodeStore({ purpose: "login-code" });

// The store caps guesses per code and the mail limiter caps codes per address, but a guesser who
// rotates IPs and requests fresh codes would still get hundreds of tries per account and day.
// This per-account counter is what bounds that.
export const LOGIN_CODE_LOCKOUT_MAX_FAILURES = 10;
export const LOGIN_CODE_LOCKOUT_MINUTES = 15;

const attempts = createLockoutCounter(
  "kumiko:auth:login-code:count:",
  "kumiko:auth:login-code:until:",
);

// A wrong code and a locked account answer alike, so neither reveals whether the account exists.
export async function verifyLoginCode(
  redis: Redis,
  requestId: string,
  code: string,
): Promise<{ readonly ok: true; readonly subject: string } | { readonly ok: false }> {
  const verified = await loginCodeStore.verify(redis, requestId, code);
  if (!verified.ok) {
    if (verified.subject !== undefined) {
      await attempts.recordFailedAttempt(
        redis,
        verified.subject,
        LOGIN_CODE_LOCKOUT_MAX_FAILURES,
        LOGIN_CODE_LOCKOUT_MINUTES,
      );
    }
    return { ok: false };
  }
  const state = await attempts.getState(redis, verified.subject);
  if (state?.lockedUntil != null && state.lockedUntil > Date.now()) return { ok: false };
  await attempts.clearState(redis, verified.subject);
  return verified;
}
