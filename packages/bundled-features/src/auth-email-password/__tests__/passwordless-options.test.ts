import { describe, expect, test } from "bun:test";
import { bootRuleViolationOf } from "../../shared/__tests__/boot-rule-violation-of.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { MIN_HMAC_SECRET_LENGTH } from "../web/constants.ts";

const hmacSecret = "x".repeat(MIN_HMAC_SECRET_LENGTH);
const appUrl = "https://app.example.com/flow";

function handlerNames(feature: ReturnType<typeof createAuthEmailPasswordFeature>): string[] {
  return Object.keys(feature.writeHandlers).map((name) => name.split(":").pop() ?? name);
}

describe("loginMethods without password", () => {
  test.each([
    ["passwordReset", { passwordReset: { hmacSecret, appUrl } }],
    ["accountLockout", { accountLockout: {} }],
    ["accountUnlock", { accountUnlock: { hmacSecret, appUrl } }],
  ] as const)("%s next to loginMethods [code] violates the boot rule", (optionName, option) => {
    const error = bootRuleViolationOf(() =>
      createAuthEmailPasswordFeature({ loginMethods: ["code"], ...option }),
    );
    expect(error.rule.id).toBe("auth-email-password/passwordless-with-password-option");
    expect(error.message).toContain(optionName);
  });

  test("the same options are fine as long as password stays a login method", () => {
    expect(() =>
      createAuthEmailPasswordFeature({
        loginMethods: ["password", "code"],
        passwordReset: { hmacSecret, appUrl },
        accountLockout: {},
        accountUnlock: { hmacSecret, appUrl },
      }),
    ).not.toThrow();
  });

  test("registers no password handlers, but keeps the code login and logout", () => {
    const names = handlerNames(
      createAuthEmailPasswordFeature({ loginMethods: ["code"], signup: { appUrl } }),
    );
    for (const absent of [
      "login",
      "change-password",
      "request-password-reset",
      "reset-password",
      "request-initial-password",
      "request-account-unlock",
    ]) {
      expect(names).not.toContain(absent);
    }
    for (const present of ["request-login-code", "login-with-code", "logout", "signup-confirm"]) {
      expect(names).toContain(present);
    }
  });

  test("the default still registers the password handlers", () => {
    const names = handlerNames(createAuthEmailPasswordFeature());
    expect(names).toContain("login");
    expect(names).toContain("change-password");
  });
});
