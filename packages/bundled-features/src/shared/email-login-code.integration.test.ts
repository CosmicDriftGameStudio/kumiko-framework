// The verify step is a Lua script, so its atomicity and single-use behaviour
// only exist against a real Redis.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTestRedis, type TestRedis } from "@cosmicdrift/kumiko-testing/stack";
import { createEmailLoginCodeStore, decoyRequestId } from "./email-login-code.ts";

let testRedis: TestRedis;
const store = createEmailLoginCodeStore({ purpose: "test-login", maxAttempts: 3 });

beforeAll(async () => {
  testRedis = await createTestRedis();
});

afterAll(async () => {
  await testRedis.cleanup();
});

beforeEach(async () => {
  await testRedis.flushNamespace();
});

function wrongCodeFor(code: string): string {
  return code === "000000" ? "000001" : "000000";
}

describe("email login code store", () => {
  test("the right code returns the subject once, then expires (single use)", async () => {
    const { requestId, code } = await store.issue(testRedis.redis, "user-1");
    expect(await store.verify(testRedis.redis, requestId, code)).toEqual({
      ok: true,
      subject: "user-1",
    });
    expect(await store.verify(testRedis.redis, requestId, code)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  test("accepts the code with surrounding and inner whitespace", async () => {
    const { requestId, code } = await store.issue(testRedis.redis, "user-1");
    const spaced = ` ${code.slice(0, 3)} ${code.slice(3)} `;
    expect(await store.verify(testRedis.redis, requestId, spaced)).toEqual({
      ok: true,
      subject: "user-1",
    });
  });

  test("wrong codes are invalid; after maxAttempts even the right code is expired", async () => {
    const { requestId, code } = await store.issue(testRedis.redis, "user-1");
    const wrong = wrongCodeFor(code);
    expect(await store.verify(testRedis.redis, requestId, wrong)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(await store.verify(testRedis.redis, requestId, wrong)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(await store.verify(testRedis.redis, requestId, wrong)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(await store.verify(testRedis.redis, requestId, code)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  test("parallel guesses cannot exceed the attempt limit", async () => {
    const { requestId, code } = await store.issue(testRedis.redis, "user-1");
    const wrong = wrongCodeFor(code);
    const guesses = await Promise.all(
      Array.from({ length: 10 }, () => store.verify(testRedis.redis, requestId, wrong)),
    );
    expect(guesses.filter((guess) => !guess.ok && guess.reason === "invalid")).toHaveLength(3);
    expect(await store.verify(testRedis.redis, requestId, code)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  test("Redis never holds the plaintext code", async () => {
    const { requestId, code } = await store.issue(testRedis.redis, "user-1");
    const keys = (await testRedis.redis.keys(`*${requestId}*`)).map((prefixed) =>
      prefixed.slice(testRedis.keyPrefix.length),
    );
    expect(keys).toHaveLength(1);
    const [key] = keys;
    if (key === undefined) throw new Error("code key missing");
    expect(key).not.toContain(code);
    const fields = await testRedis.redis.hgetall(key);
    expect(Object.values(fields)).not.toContain(code);
    expect(fields["codeHash"]).toMatch(/^[0-9a-f]{64}$/);
    expect(await testRedis.redis.ttl(key)).toBeGreaterThan(0);
  });

  test("revoke invalidates an issued code", async () => {
    const { requestId, code } = await store.issue(testRedis.redis, "user-1");
    await store.revoke(testRedis.redis, requestId);
    expect(await store.verify(testRedis.redis, requestId, code)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  test("a decoy requestId verifies as expired", async () => {
    expect(await store.verify(testRedis.redis, decoyRequestId(), "123456")).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  test("a code of one purpose does not verify under another", async () => {
    const { requestId, code } = await store.issue(testRedis.redis, "user-1");
    const other = createEmailLoginCodeStore({ purpose: "other-purpose" });
    expect(await other.verify(testRedis.redis, requestId, code)).toEqual({
      ok: false,
      reason: "expired",
    });
  });
});
