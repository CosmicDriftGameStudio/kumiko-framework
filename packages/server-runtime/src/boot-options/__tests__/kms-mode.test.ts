import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { resolveKmsMode } from "../kms-mode.ts";
import { prodKmsModeDefault } from "../prod-boot-defaults.ts";

const COMPLETE_TRIO = {
  PLATFORM_KEK: randomBytes(32).toString("base64"),
  SUBJECT_KEYS_DATABASE_URL: "postgres://kms:kms@127.0.0.1:1/subject_keys",
  KUMIKO_BLIND_INDEX_KEY: randomBytes(32).toString("base64"),
};
const PARTIAL_TRIO = { PLATFORM_KEK: COMPLETE_TRIO.PLATFORM_KEK };

describe("resolveKmsMode", () => {
  test("unset passes the low-level fields through unchanged, even with a trio in the env", async () => {
    const kms = new InMemoryKmsAdapter();
    const resolved = await resolveKmsMode(undefined, { kms, blindIndexKey: "bidx" }, COMPLETE_TRIO);
    expect(resolved.kms).toBe(kms);
    expect(resolved.blindIndexKey).toBe("bidx");
    expect(resolved.allowPlaintextPii).toBeUndefined();

    const none = await resolveKmsMode(undefined, {}, COMPLETE_TRIO);
    expect(none.kms).toBeUndefined();
  });

  test("plaintextReason opts out without reading the env", async () => {
    const resolved = await resolveKmsMode({ plaintextReason: "demo app" }, {}, COMPLETE_TRIO);
    expect(resolved.allowPlaintextPii).toBe("demo app");
    expect(resolved.kms).toBeUndefined();
  });

  test.each<[string, Parameters<typeof resolveKmsMode>, RegExp | string]>([
    [
      "kmsMode next to a low-level field",
      ["required", { allowPlaintextPii: "legacy" }, COMPLETE_TRIO],
      /cannot be combined/,
    ],
    ["an empty plaintextReason", [{ plaintextReason: " " }, {}, {}], /reason/],
    [
      "a placeholder plaintextReason",
      [{ plaintextReason: "todo" }, {}, {}],
      '[runProdApp] kmsMode.plaintextReason must name a reason (the reason "todo" is a placeholder',
    ],
    ['"required" with an empty trio', ["required", {}, {}], /kmsMode "required"/],
    ['"optional" with a partial trio', ["optional", {}, PARTIAL_TRIO], /all-or-none/],
    ['"required" with a partial trio', ["required", {}, PARTIAL_TRIO], /all-or-none/],
  ])("%s is refused", async (_case, args, message) => {
    await expect(resolveKmsMode(...args)).rejects.toThrow(message);
  });

  test('"optional" with an empty trio leaves the PII gate in charge', async () => {
    const resolved = await resolveKmsMode("optional", {}, {});
    expect(resolved.kms).toBeUndefined();
    expect(resolved.allowPlaintextPii).toBeUndefined();
  });

  test("a complete trio wires the adapter and the blind-index key", async () => {
    const resolved = await resolveKmsMode("required", {}, COMPLETE_TRIO);
    try {
      expect(resolved.kms).toBeDefined();
      expect(resolved.blindIndexKey).toBe(COMPLETE_TRIO.KUMIKO_BLIND_INDEX_KEY);
    } finally {
      await resolved.close();
    }
  });
});

describe("prodKmsModeDefault", () => {
  const PRODUCTION = { NODE_ENV: "production" };

  test('defaults to "optional" in production', () => {
    expect(prodKmsModeDefault({}, PRODUCTION)).toBe("optional");
  });

  test("keeps an explicit kmsMode in production", () => {
    expect(prodKmsModeDefault({ kmsMode: "required" }, PRODUCTION)).toBe("required");
    const plaintext = { plaintextReason: "demo" };
    expect(prodKmsModeDefault({ kmsMode: plaintext }, PRODUCTION)).toBe(plaintext);
  });

  test("leaves the low-level KMS fields alone", () => {
    expect(prodKmsModeDefault({ blindIndexKey: "x" }, PRODUCTION)).toBeUndefined();
    expect(prodKmsModeDefault({ allowPlaintextPii: "demo" }, PRODUCTION)).toBeUndefined();
  });

  test("sets nothing outside production", () => {
    expect(prodKmsModeDefault({}, { NODE_ENV: "test" })).toBeUndefined();
    expect(prodKmsModeDefault({}, {})).toBeUndefined();
  });
});
