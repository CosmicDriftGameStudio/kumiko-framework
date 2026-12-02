import { describe, expect, test } from "bun:test";
import { validatePasskeyOptions } from "../config.ts";
import { passkeyLoginFailed, passkeyNotFound } from "../errors.ts";
import { listPasskeysQuery } from "../handlers/list.query.ts";
import { defaultTranslations } from "../web/i18n.ts";

const valid = {
  rpId: "studio.example.com",
  rpName: "Studio",
  origins: ["https://studio.example.com"],
};

describe("validatePasskeyOptions", () => {
  test("accepts a host, a subdomain origin and http on localhost", () => {
    const subdomain = { ...valid, origins: ["https://login.studio.example.com"] };
    const localhost = { rpId: "localhost", rpName: "Dev", origins: ["http://localhost:3000"] };
    expect(validatePasskeyOptions(valid)).toEqual(valid);
    expect(validatePasskeyOptions(subdomain)).toEqual(subdomain);
    expect(validatePasskeyOptions(localhost)).toEqual(localhost);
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
  test.each([
    ["login failed", passkeyLoginFailed(), "Passkey sign-in failed."],
    ["not found", passkeyNotFound(), "Passkey not found."],
  ])("the %s error has its en translation", (_label, failure, message) => {
    expect(defaultTranslations["en"]?.[failure.error.i18nKey]).toBe(message);
  });
});

test("the passkey list reloads live when a passkey is registered from the add panel", () => {
  expect(listPasskeysQuery.liveEntities).toEqual(["user-passkey"]);
});
