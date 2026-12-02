import { describe, expect, test } from "bun:test";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { bootRuleViolationOf } from "../../shared/__tests__/boot-rule-violation-of.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { assertCodeLoginHasNoEmailMfaFactor } from "../validate-options.ts";
import { MIN_HMAC_SECRET_LENGTH } from "../web/constants.ts";

describe("auth-email-password boot rules", () => {
  test("a short hmacSecret violates hmac-secret-too-short", () => {
    const error = bootRuleViolationOf(() =>
      createAuthEmailPasswordFeature({
        accountUnlock: {
          hmacSecret: "x".repeat(MIN_HMAC_SECRET_LENGTH - 1),
          appUrl: "https://app.example.com/flow",
        },
      }),
    );
    expect(error.rule.id).toBe("auth-email-password/hmac-secret-too-short");
    expect(error.message).toContain("accountUnlock.hmacSecret must be");
  });
});

describe("auth-email-password login methods boot rule", () => {
  test("an empty loginMethods list violates login-methods-invalid", () => {
    const error = bootRuleViolationOf(() => createAuthEmailPasswordFeature({ loginMethods: [] }));
    expect(error.rule.id).toBe("auth-email-password/login-methods-invalid");
  });
});

describe("auth-email-password code login with the e-mail MFA factor", () => {
  const fakeMfa = (withEmailFactor: boolean) => ({
    name: "auth-mfa",
    writeHandlers: withEmailFactor ? { "enable-email-start": {} } : {},
  });

  test("code login next to auth-mfa with the e-mail factor violates the rule", () => {
    const error = bootRuleViolationOf(() =>
      assertCodeLoginHasNoEmailMfaFactor([fakeMfa(true) as unknown as FeatureDefinition]),
    );
    expect(error.rule.id).toBe("auth-email-password/code-login-with-email-factor");
  });

  test("code login next to a TOTP-only auth-mfa is fine", () => {
    expect(() =>
      assertCodeLoginHasNoEmailMfaFactor([fakeMfa(false) as unknown as FeatureDefinition]),
    ).not.toThrow();
  });
});
