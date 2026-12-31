import { describe, expect, test } from "bun:test";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { bootRuleViolationOf } from "../../shared/__tests__/boot-rule-violation-of.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import {
  assertCodeLoginHasNoEmailMfaFactor,
  assertMfaStatusCheckerIsWired,
  assertSignupConsentTypesRequireOptIn,
} from "../validate-options.ts";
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

describe("auth-email-password next to auth-mfa", () => {
  const mfa = { name: "auth-mfa", writeHandlers: {} } as unknown as FeatureDefinition;

  test("without an mfaStatusChecker it violates the rule", () => {
    const error = bootRuleViolationOf(() => assertMfaStatusCheckerIsWired([mfa], false));
    expect(error.rule.id).toBe("auth-email-password/mfa-without-status-checker");
  });

  test("with the checker it is fine", () => {
    expect(() => assertMfaStatusCheckerIsWired([mfa], true)).not.toThrow();
  });

  test("without auth-mfa no checker is needed", () => {
    expect(() => assertMfaStatusCheckerIsWired([], false)).not.toThrow();
  });
});

describe("auth-email-password signup consent notification types", () => {
  const fakeFeature = (requiresOptIn: boolean, unsubscribe = true) =>
    ({
      name: "promo",
      notifications: { news: { requiresOptIn, unsubscribe } },
    }) as unknown as FeatureDefinition;
  const ruleOf = (types: readonly string[], features: readonly FeatureDefinition[]) =>
    bootRuleViolationOf(() =>
      assertSignupConsentTypesRequireOptIn({ notificationTypes: types }, features),
    );

  test("an empty list violates the rule", () => {
    expect(ruleOf([], [fakeFeature(true)]).rule.id).toBe(
      "auth-email-password/signup-consent-notification-types",
    );
  });

  test("an unregistered type violates the rule and names the type", () => {
    expect(ruleOf(["promo:notify:nope"], [fakeFeature(true)]).message).toContain(
      "promo:notify:nope",
    );
  });

  test("a feature without any notifications violates the rule instead of crashing the boot", () => {
    const bare = { name: "promo" } as unknown as FeatureDefinition;
    expect(ruleOf(["promo:notify:news"], [bare]).message).toContain("promo:notify:news");
  });

  test("a type without requiresOptIn violates the rule", () => {
    expect(ruleOf(["promo:notify:news"], [fakeFeature(false)]).message).toContain("requiresOptIn");
  });

  test("a type without an unsubscribe link violates the rule", () => {
    expect(ruleOf(["promo:notify:news"], [fakeFeature(true, false)]).message).toContain(
      "unsubscribe",
    );
  });

  test("a registered opt-in type passes", () => {
    expect(() =>
      assertSignupConsentTypesRequireOptIn({ notificationTypes: ["promo:notify:news"] }, [
        fakeFeature(true),
      ]),
    ).not.toThrow();
  });
});

describe("auth-email-password signup consent boot wiring", () => {
  test("the feature runs the check, so an empty type list stops the boot", () => {
    const feature = createAuthEmailPasswordFeature({
      signup: { tokenTtlMinutes: 60, appUrl: "https://app.example.com/signup/complete" },
      signupConsent: { notificationTypes: [] },
    });
    const error = bootRuleViolationOf(() => {
      for (const check of feature.bootChecks) check({ features: [feature] });
    });
    expect(error.rule.id).toBe("auth-email-password/signup-consent-notification-types");
  });
});

describe("auth-email-password MFA checker boot wiring", () => {
  const mfa = { name: "auth-mfa", writeHandlers: {} } as unknown as FeatureDefinition;
  const loginLink = { appUrl: "https://app.example.com/login/link" };
  const runBootChecks = (feature: ReturnType<typeof createAuthEmailPasswordFeature>) => {
    for (const check of feature.bootChecks) check({ features: [feature, mfa] });
  };

  test.each([
    ["password", {}],
    ["code", { loginMethods: ["code"], loginCode: { appUrl: "https://app.example.com/login" } }],
    ["sign-in link", { loginLink }],
  ] as const)(
    "%s login stops the boot next to auth-mfa when no checker is wired",
    (_name, options) => {
      const error = bootRuleViolationOf(() =>
        runBootChecks(createAuthEmailPasswordFeature(options)),
      );
      expect(error.rule.id).toBe("auth-email-password/mfa-without-status-checker");
    },
  );

  test("with a checker the boot passes", () => {
    const feature = createAuthEmailPasswordFeature({
      loginLink,
      mfaStatusChecker: async () => ({ required: false }),
    });
    expect(() => runBootChecks(feature)).not.toThrow();
  });
});
