import { describe, expect, test } from "bun:test";
import { resolveAppKeys } from "../resolve-keys";

const throwawayKey = Buffer.alloc(32, 1).toString("base64");

const fakeKeyManager = Object.assign(async () => Response.json({ plaintext: throwawayKey }), {
  preconnect: globalThis.fetch.preconnect,
});

describe("keys from a key manager", () => {
  test("decrypts ciphertext slots and keeps a plaintext slot", async () => {
    const lines: string[] = [];
    const env = await resolveAppKeys(
      {
        PLATFORM_KEK_CIPHERTEXT: "wrapped",
        KUMIKO_BLIND_INDEX_KEY: "already-plain",
        PLATFORM_KEK_KMS_KEY_ID: "test-key-id",
        PLATFORM_KEK_KMS_TOKEN: "test-token",
      },
      { fetch: fakeKeyManager, log: (line) => lines.push(line) },
    );

    expect(env["PLATFORM_KEK"]).toBe(throwawayKey);
    expect(env["KUMIKO_BLIND_INDEX_KEY"]).toBe("already-plain");
    expect(lines).toContain(
      "[my-app] PLATFORM_KEK source=key-manager keyId=test-key-id region=fr-par",
    );
  });

  test("fails when a ciphertext has no key id and token", async () => {
    await expect(
      resolveAppKeys({ PLATFORM_KEK_CIPHERTEXT: "wrapped" }, { fetch: fakeKeyManager }),
    ).rejects.toThrow("PLATFORM_KEK_KMS_KEY_ID");
  });
});
