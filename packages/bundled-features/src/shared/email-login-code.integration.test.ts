// The verify step is a Lua script, so its atomicity and single-use behaviour
// only exist against a real Redis.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestRedis, type TestRedis } from "@cosmicdrift/kumiko-testing/stack";
import {
  createEmailLoginCodeStore,
  decoyRequestId,
  LOGIN_CODE_DECOY_SUBJECT,
} from "./email-login-code.ts";
import { createGuardedCodeVerifier } from "./guarded-code-verify.ts";

const EXPIRED = { ok: false, reason: "expired" } as const;
const INVALID = { ok: false, reason: "invalid", subject: "user-1" } as const;
const ACCEPTED = { ok: true, subject: "user-1" } as const;

let testRedis: TestRedis;
beforeAll(async () => {
  testRedis = await createTestRedis();
});
afterAll(() => testRedis.cleanup());

const store = createEmailLoginCodeStore({ purpose: "test-login", maxAttempts: 3 });

async function issueCode() {
  const { redis } = testRedis;
  const { requestId, code } = await store.issue(redis, "user-1");
  const wrongCode = code === "000000" ? "000001" : "000000";
  const verify = (presented: string) => store.verify(redis, requestId, presented);
  return { requestId, code, verify, guessWrong: () => verify(wrongCode) };
}

test("the right code returns the subject once, then expires (single use)", async () => {
  const { code, verify } = await issueCode();
  expect(await verify(code)).toEqual(ACCEPTED);
  expect(await verify(code)).toEqual(EXPIRED);
});

test("accepts the code with surrounding and inner whitespace", async () => {
  const { code, verify } = await issueCode();
  expect(await verify(` ${code.slice(0, 3)} ${code.slice(3)} `)).toEqual(ACCEPTED);
});

test("wrong codes are invalid; after maxAttempts even the right code is expired", async () => {
  const { code, verify, guessWrong } = await issueCode();
  for (let attempt = 0; attempt < 3; attempt++) expect(await guessWrong()).toEqual(INVALID);
  expect(await verify(code)).toEqual(EXPIRED);
});

test("parallel guesses cannot exceed the attempt limit", async () => {
  const { code, verify, guessWrong } = await issueCode();
  const guesses = await Promise.all(Array.from({ length: 10 }, guessWrong));
  expect(guesses.filter((guess) => !guess.ok && guess.reason === "invalid")).toHaveLength(3);
  expect(await verify(code)).toEqual(EXPIRED);
});

test("Redis never holds the plaintext code", async () => {
  const { requestId, code } = await issueCode();
  const { redis, keyPrefix } = testRedis;
  const keys = await redis.keys(`*${requestId}*`);
  expect(keys).toHaveLength(1);
  const key = String(keys[0]).slice(keyPrefix.length);
  expect(key).not.toContain(code);
  const fields = await redis.hgetall(key);
  expect(Object.values(fields)).not.toContain(code);
  expect(fields["codeHash"]).toMatch(/^[0-9a-f]{64}$/);
  expect(await redis.ttl(key)).toBeGreaterThan(0);
});

test("a revoked code, a decoy requestId and a code of another purpose verify as expired", async () => {
  const { redis } = testRedis;
  const { requestId, code, verify } = await issueCode();
  const otherPurpose = createEmailLoginCodeStore({ purpose: "other-purpose" });
  expect(await otherPurpose.verify(redis, requestId, code)).toEqual(EXPIRED);
  expect(await store.verify(redis, decoyRequestId(), "123456")).toEqual(EXPIRED);
  await store.revoke(redis, requestId);
  expect(await verify(code)).toEqual(EXPIRED);
});

test("the right code of an address without an account signs nobody in", async () => {
  const { redis } = testRedis;
  const verifyGuarded = createGuardedCodeVerifier(store, "test-login-failures:");
  const real = await store.issue(redis, "user-1");
  const decoy = await store.issue(redis, LOGIN_CODE_DECOY_SUBJECT);
  expect(await verifyGuarded(redis, real.requestId, real.code)).toEqual(ACCEPTED);
  expect(await verifyGuarded(redis, decoy.requestId, decoy.code)).toEqual({ ok: false });
});
