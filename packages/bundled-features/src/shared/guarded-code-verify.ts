import type { Redis } from "ioredis";
import {
  type createEmailLoginCodeStore,
  EMAIL_LOGIN_CODE_MAX_ATTEMPTS,
  LOGIN_CODE_DECOY_SUBJECT,
} from "./email-login-code.ts";

// There is no hard lock: anybody can request codes for an address, so a lock would let a stranger
// shut its owner out. Instead an account that collects many wrong codes is "under attack" and each
// of its requestIds gets one guess. The owner's fresh code still works on the first try, a guesser
// gets one 1-in-a-million try per mail.
export const LOGIN_CODE_ATTACK_FAILURES = 10;
export const LOGIN_CODE_ATTACK_WINDOW_SECONDS = 24 * 3600;
export const LOGIN_CODE_ATTEMPTS_UNDER_ATTACK = 1;

type CodeStore = ReturnType<typeof createEmailLoginCodeStore>;

// A wrong code and an expired one answer alike, so neither reveals whether the account exists.
// `failuresKeyPrefix` keeps the miss counters of different code purposes apart.
export function createGuardedCodeVerifier(store: CodeStore, failuresKeyPrefix: string) {
  const failuresKey = (subject: string): string => `${failuresKeyPrefix}${subject}`;

  async function attemptCapFor(redis: Redis, subject: string): Promise<number> {
    const failures = Number(await redis.get(failuresKey(subject)));
    return failures >= LOGIN_CODE_ATTACK_FAILURES
      ? LOGIN_CODE_ATTEMPTS_UNDER_ATTACK
      : EMAIL_LOGIN_CODE_MAX_ATTEMPTS;
  }

  async function recordFailure(redis: Redis, subject: string): Promise<void> {
    const failures = await redis.incr(failuresKey(subject));
    if (failures === 1) await redis.expire(failuresKey(subject), LOGIN_CODE_ATTACK_WINDOW_SECONDS);
  }

  return async function verify(
    redis: Redis,
    requestId: string,
    code: string,
  ): Promise<{ readonly ok: true; readonly subject: string } | { readonly ok: false }> {
    const verified = await store.verify(redis, requestId, code, {
      maxAttemptsFor: (subject) => attemptCapFor(redis, subject),
    });
    if (!verified.ok) {
      if (verified.subject !== undefined && verified.subject !== LOGIN_CODE_DECOY_SUBJECT) {
        await recordFailure(redis, verified.subject);
      }
      return { ok: false };
    }
    if (verified.subject === LOGIN_CODE_DECOY_SUBJECT) return { ok: false };
    await redis.del(failuresKey(verified.subject));
    return verified;
  };
}
