import { describe, expect, test } from "bun:test";
import type { Redis } from "ioredis";
import { createEmailLoginCodeStore, decoyRequestId } from "./email-login-code.ts";

// Any property access means the store touched Redis.
function untouchableRedis(): Redis {
  return new Proxy(
    {},
    {
      get(_target, property) {
        throw new Error(`unexpected Redis call: ${String(property)}`);
      },
    },
  ) as Redis;
}

describe("email login code store (no Redis)", () => {
  const store = createEmailLoginCodeStore({ purpose: "unit" });

  test("rejects a purpose outside [a-z0-9-]", () => {
    expect(() => createEmailLoginCodeStore({ purpose: "Bad Purpose" })).toThrow();
    expect(() => createEmailLoginCodeStore({ purpose: "" })).toThrow();
  });

  test("malformed code or requestId is invalid without touching Redis", async () => {
    const redis = untouchableRedis();
    const requestId = decoyRequestId();
    for (const code of ["", "12345", "1234567", "abcdef", "12 34", "12345a"]) {
      expect(await store.verify(redis, requestId, code)).toEqual({ ok: false, reason: "invalid" });
    }
    for (const badId of ["", "short", "has spaces has spaces!!", "a".repeat(40)]) {
      expect(await store.verify(redis, badId, "123456")).toEqual({ ok: false, reason: "invalid" });
    }
  });

  test("decoy requestIds are base64url and unique", () => {
    const first = decoyRequestId();
    expect(first).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(decoyRequestId()).not.toBe(first);
  });
});
