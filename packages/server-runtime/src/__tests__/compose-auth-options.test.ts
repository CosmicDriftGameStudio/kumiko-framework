import { describe, expect, test } from "bun:test";
import { type AuthOptionsCarrier, buildComposeAuthOptions } from "../compose-auth-options.ts";
import type { AppRuntimeAuthOptions } from "../run-prod-app.ts";

describe("buildComposeAuthOptions", () => {
  test("passes the signup consent through to the auth feature", () => {
    const signupConsent = { notificationTypes: ["app:notify:offers"] } as const;
    const options = buildComposeAuthOptions({
      signup: { appUrl: "https://app.example/signup" },
      signupConsent,
    });
    expect(options?.signupConsent).toEqual(signupConsent);
  });

  // A new auth option is a type error here until it is listed (Required) and until the run*App auth
  // block takes it (Pick); the assertion then fails until buildComposeAuthOptions passes it on.
  test("passes every option of the auth feature through", () => {
    const appUrl = "https://app.example/page";
    const auth: Required<AuthOptionsCarrier> &
      Pick<AppRuntimeAuthOptions, keyof AuthOptionsCarrier> = {
      passwordReset: { hmacSecret: "secret", appUrl },
      emailVerification: { hmacSecret: "secret", appUrl },
      emailChange: { appUrl, tokenTtlMinutes: 30 },
      accountUnlock: { hmacSecret: "secret", appUrl },
      accountLockout: { maxFailedAttempts: 5 },
      signup: { appUrl },
      signupConsent: { notificationTypes: ["app:notify:offers"] },
      invite: { appUrl },
      loginMethods: ["password"],
      loginCode: {},
      loginLink: { appUrl, landingPath: "/offers", reasonKey: "app:reason", tokenTtlMinutes: 60 },
    };
    expect(buildComposeAuthOptions(auth)).toEqual(auth);
  });

  test("leaves the signup consent out when the app sets none", () => {
    const options = buildComposeAuthOptions({ signup: { appUrl: "https://app.example/signup" } });
    expect(options).toBeDefined();
    expect(options && "signupConsent" in options).toBe(false);
  });
});
