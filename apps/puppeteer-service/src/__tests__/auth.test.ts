import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { verifyBearer } from "../auth";

const KEY = "k".repeat(32);
const SHARED = "shared-token-1234567";
const sig = (appId: string, key = KEY) => createHmac("sha256", key).update(appId).digest("base64url");
const bearer = (appId: string, signature = sig(appId)) => `Bearer ${appId}.${signature}`;
const config = { authToken: SHARED, appTokenKey: KEY, blockedAppIds: new Set(["blocked"]) };

describe("verifyBearer", () => {
  test("shared token ok", () => {
    expect(verifyBearer(`Bearer ${SHARED}`, config)).toBe(true);
  });

  test("app token ok", () => {
    expect(verifyBearer(bearer("app-a"), config)).toBe(true);
  });

  test("appId containing dots splits at the last dot", () => {
    expect(verifyBearer(bearer("a.b"), config)).toBe(true);
  });

  test("wrong sig rejected", () => {
    expect(verifyBearer(bearer("app-a", sig("app-a", "x".repeat(32))), config)).toBe(false);
    expect(verifyBearer(bearer("app-a", "short"), config)).toBe(false);
  });

  test("other appId with the sig of A rejected", () => {
    expect(verifyBearer(bearer("app-b", sig("app-a")), config)).toBe(false);
  });

  test("blocked appId rejected", () => {
    expect(verifyBearer(bearer("blocked"), config)).toBe(false);
  });

  test("without key an app token is rejected, shared token still ok", () => {
    const noKey = { ...config, appTokenKey: undefined };
    expect(verifyBearer(bearer("app-a"), noKey)).toBe(false);
    expect(verifyBearer(`Bearer ${SHARED}`, noKey)).toBe(true);
  });

  test("missing or malformed header rejected", () => {
    expect(verifyBearer(undefined, config)).toBe(false);
    expect(verifyBearer("Bearer nodot", config)).toBe(false);
  });
});
