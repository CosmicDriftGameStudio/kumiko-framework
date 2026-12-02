import { describe, expect, test } from "bun:test";
import { validatePasskeyOptions } from "../config.ts";
import { passkeyLoginFailed, passkeyNotFound } from "../errors.ts";
import { defaultTranslations } from "../web/i18n.ts";

const valid = {
  rpId: "studio.example.com",
  rpName: "Studio",
  origins: ["https://studio.example.com"],
};

describe("validatePasskeyOptions", () => {
  test("accepts a host, a subdomain origin and http on localhost", () => {
    expect(() => validatePasskeyOptions(valid)).not.toThrow();
    expect(() =>
      validatePasskeyOptions({ ...valid, origins: ["https://login.studio.example.com"] }),
    ).not.toThrow();
    expect(() =>
      validatePasskeyOptions({
        rpId: "localhost",
        rpName: "Dev",
        origins: ["http://localhost:3000"],
      }),
    ).not.toThrow();
  });

  test.each([
    ["rpId with scheme", { ...valid, rpId: "https://studio.example.com" }],
    ["rpId with port", { ...valid, rpId: "studio.example.com:443" }],
    ["empty origins", { ...valid, origins: [] }],
    ["http origin off localhost", { ...valid, origins: ["http://studio.example.com"] }],
    ["origin on another host", { ...valid, origins: ["https://evil.example.org"] }],
    ["origin with path", { ...valid, origins: ["https://studio.example.com/login"] }],
    ["empty rpName", { ...valid, rpName: " " }],
  ])("rejects %s", (_label, options) => {
    expect(() => validatePasskeyOptions(options)).toThrow("[auth-passkey]");
  });
});

describe("auth-passkey errors", () => {
  test("every error i18nKey is registered in the en translations", () => {
    for (const failure of [passkeyLoginFailed(), passkeyNotFound()]) {
      expect(defaultTranslations["en"]?.[failure.error.i18nKey]).toBeDefined();
    }
  });
});
