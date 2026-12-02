import { describe, expect, test } from "bun:test";
import { createAuthMfaFeature } from "../feature.ts";

const SECRETS = {
  issuer: "Kumiko Test",
  setupTokenSecret: "test-mfa-setup-token-secret-at-least-32-bytes!!",
  challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
};

describe("adminReset and factors", () => {
  test("adminReset without totp in factors is rejected at feature creation", () => {
    expect(() =>
      createAuthMfaFeature({ ...SECRETS, factors: ["email"], adminReset: { appName: "App" } }),
    ).toThrow('adminReset needs "totp" in factors');
  });

  test("adminReset with totp in factors is accepted", () => {
    expect(() =>
      createAuthMfaFeature({
        ...SECRETS,
        factors: ["totp", "email"],
        adminReset: { appName: "App" },
      }),
    ).not.toThrow();
  });

  test("email-only factors without adminReset are accepted", () => {
    expect(() => createAuthMfaFeature({ ...SECRETS, factors: ["email"] })).not.toThrow();
  });
});
