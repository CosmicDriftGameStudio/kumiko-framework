import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { postAnonymously, storedAccount } from "../../__tests__/account-stage.ts";
import { getLockoutState } from "../lockout-store.ts";
import { signUnlockToken } from "../unlock-token.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";
import { answerOf, answersInTurn, authStackForSuite, REFUSED, unusedEmail } from "./auth-stage.ts";

const MAX_ATTEMPTS = 3;
const LOCK_MINUTES = 1;
const LOCKED = `423 ${AuthErrors.accountLocked}`;
const UNLOCK_SECRET = randomBytes(32).toString("base64");
const UNLOCK_URL = "https://app.example.com/unlock-account";

const { stack, sentMails, login, signIn } = authStackForSuite({
  mails: true,
  auth: {
    accountLockout: { maxFailedAttempts: MAX_ATTEMPTS, lockoutDurationMinutes: LOCK_MINUTES },
    accountUnlock: { hmacSecret: UNLOCK_SECRET, tokenTtlMinutes: 15, appUrl: UNLOCK_URL },
  },
  authConfig: {
    accountUnlock: {
      requestHandler: AuthHandlers.requestAccountUnlock,
      confirmHandler: AuthHandlers.confirmAccountUnlock,
    },
  },
});

const lockoutOf = ({ id }: { id: string }) => getLockoutState(stack.redis.redis, id);
const failLogins = (email: string, times = MAX_ATTEMPTS) =>
  answersInTurn(times, (attempt) => login(email, `wrong-${attempt}`));

async function lockedAccount() {
  const account = await storedAccount(stack);
  await failLogins(account.email);
  expect(await lockoutOf(account)).toEqual({
    failureCount: MAX_ATTEMPTS,
    lockedUntil: expect.any(Number),
  });
  return account;
}

describe("wrong passwords", () => {
  test("are counted, and the last allowed one locks the account for a minute", async () => {
    const account = await storedAccount(stack);
    for (const failureCount of [1, 2]) {
      expect(await failLogins(account.email, 1)).toEqual([REFUSED]);
      expect(await lockoutOf(account)).toEqual({ failureCount, lockedUntil: null });
    }

    await failLogins(account.email, 1);

    const { failureCount, lockedUntil } = (await lockoutOf(account)) ?? {};
    expect(failureCount).toBe(MAX_ATTEMPTS);
    const msUntilUnlock = (lockedUntil ?? 0) - Date.now();
    expect(msUntilUnlock).toBeGreaterThan(50_000);
    expect(msUntilUnlock).toBeLessThan(70_000);
  });

  test("are all counted when they arrive at the same time", async () => {
    const account = await storedAccount(stack);
    const attempts = Array.from({ length: MAX_ATTEMPTS }, (_, n) =>
      login(account.email, `wrong-${n}`),
    );
    for (const { status } of await Promise.all(attempts)) expect(status).not.toBe(200);
    const state = await lockoutOf(account);
    expect(state?.failureCount).toBe(MAX_ATTEMPTS);
    expect(state?.lockedUntil).toBeNumber();
  });

  test("are forgotten after a login", async () => {
    const account = await storedAccount(stack);
    await failLogins(account.email, 2);
    expect((await lockoutOf(account))?.failureCount).toBe(2);
    await signIn(account);
    expect(await lockoutOf(account)).toBeNull();
  });

  test("get the same answers for a known, a differently spelled and an unknown email", async () => {
    const registered = await storedAccount(stack);
    const { email } = await storedAccount(stack);
    for (const typed of [registered.email, email.toUpperCase(), unusedEmail()]) {
      const answers = await failLogins(typed, MAX_ATTEMPTS + 1);
      expect(answers).toEqual([REFUSED, REFUSED, REFUSED, LOCKED]);
    }
    expect(await answerOf(await login(email, "wrong-probe"))).toBe(LOCKED);
  });
});

describe("a locked account", () => {
  test("refuses the right password, says for how long and counts nothing more", async () => {
    const account = await lockedAccount();
    const locked = await lockoutOf(account);

    const response = await login(account.email);

    expect(await answerOf(response)).toBe(LOCKED);
    const { retryAfterSeconds } = (await response.json()).error.details;
    expect(retryAfterSeconds).toBeGreaterThan(0);
    expect(retryAfterSeconds).toBeLessThanOrEqual(LOCK_MINUTES * 60);
    await failLogins(account.email, 5);
    expect(await lockoutOf(account)).toEqual(locked);
  });

  // What Redis holds once a lock ran out: the counter without its "until" key.
  async function accountWithExpiredLock() {
    const account = await storedAccount(stack);
    const counter = `kumiko:auth:lockout:count:${account.id}`;
    await stack.redis.redis.set(counter, String(MAX_ATTEMPTS), "EX", 3600);
    return account;
  }

  test("is locked again by the first wrong password after the lock ran out", async () => {
    const account = await accountWithExpiredLock();
    expect(await failLogins(account.email, 1)).toEqual([REFUSED]);
    const state = await lockoutOf(account);
    expect(state?.failureCount).toBe(MAX_ATTEMPTS + 1);
    expect(state?.lockedUntil).toBeNumber();
    expect(await failLogins(account.email, 1)).toEqual([LOCKED]);
  });

  test("starts at zero after a login once the lock ran out", async () => {
    const account = await accountWithExpiredLock();
    await signIn(account);
    expect(await lockoutOf(account)).toBeNull();
  });
});

describe("the unlock link", () => {
  const request = (email: string) =>
    postAnonymously(stack, "/api/auth/request-account-unlock", { email });
  const confirm = (payload: object) =>
    postAnonymously(stack, "/api/auth/confirm-account-unlock", payload);
  const tokenFor = ({ id }: { id: string }) => signUnlockToken(id, 15, UNLOCK_SECRET).token;

  test("is mailed to a known address only, with the same answer", async () => {
    const { email } = await storedAccount(stack);
    for (const address of [email, unusedEmail()]) {
      const response = await request(address);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ isSuccess: true });
    }
    expect(sentMails.map(({ to }) => to)).toEqual([email]);
    expect(sentMails[0]?.text).toContain(`${UNLOCK_URL}?token=`);
    expect(sentMails[0]?.html).toContain(`${UNLOCK_URL}?token&#x3D;`);
  });

  test("clears lock and counter: one more wrong password does not lock again", async () => {
    const account = await lockedAccount();
    const token = tokenFor(account);

    const response = await confirm({ token });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ isSuccess: true });
    expect(await lockoutOf(account)).toBeNull();
    expect(await failLogins(account.email, 1)).toEqual([REFUSED]);
    expect(await lockoutOf(account)).toEqual({ failureCount: 1, lockedUntil: null });
    await signIn(account);
    expect((await confirm({ token })).status).toBe(200);
  });

  test("does nothing to an account that is not locked", async () => {
    const account = await storedAccount(stack);
    expect((await confirm({ token: tokenFor(account) })).status).toBe(200);
    expect(await lockoutOf(account)).toBeNull();
  });

  const past = Temporal.Now.instant().subtract({ minutes: 30 });
  test.each<[string, (id: string) => string]>([
    ["altered", (id) => `${tokenFor({ id }).slice(0, -3)}XXX`],
    ["foreign", (id) => signUnlockToken(id, 15, "wrong-secret-wrong-secret-wrong!!").token],
    ["expired", (id) => signUnlockToken(id, 15, UNLOCK_SECRET, past).token],
  ])("with an %s token is refused and keeps the lock", async (_case, forge) => {
    const account = await lockedAccount();
    const locked = await lockoutOf(account);
    const response = await confirm({ token: forge(account.id) });
    expect(await answerOf(response)).toBe(`422 ${AuthErrors.invalidUnlockToken}`);
    expect(await lockoutOf(account)).toEqual(locked);
  });

  test("without a token is an invalid request", async () => {
    expect(await answerOf(await confirm({ wrong: "shape" }))).toBe("400 invalid_body");
  });
});

describe("without Redis for the handlers", () => {
  const degraded = authStackForSuite({
    auth: { accountLockout: { maxFailedAttempts: 2, lockoutDurationMinutes: LOCK_MINUTES } },
    context: { redis: undefined },
  });

  test("logins work and nothing is ever locked", async () => {
    const account = await storedAccount(degraded.stack);
    await degraded.signIn(account);
    const answers = await answersInTurn(5, (n) => degraded.login(account.email, `wrong-${n}`));
    expect(answers).toEqual(Array.from({ length: 5 }, () => REFUSED));
    await degraded.signIn(account);
  });
});
