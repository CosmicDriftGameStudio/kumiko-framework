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

  // Required<> makes a new auth option a type error here until it is listed, and the key comparison
  // fails until buildComposeAuthOptions passes it on.
  test("passes every option of the auth feature through, and the run*App auth block takes each", () => {
    const appUrl = "https://app.example/page";
    const auth: Required<AuthOptionsCarrier> = {
      passwordReset: { hmacSecret: "secret", appUrl },
      emailVerification: { hmacSecret: "secret", appUrl },
      accountUnlock: { hmacSecret: "secret", appUrl },
      accountLockout: { maxFailedAttempts: 5 },
      signup: { appUrl },
      signupConsent: { notificationTypes: ["app:notify:offers"] },
      invite: { appUrl },
      loginMethods: ["password"],
      loginCode: {},
      loginLink: { appUrl, landingPath: "/offers", reasonKey: "app:reason", tokenTtlMinutes: 60 },
    };
    const takenByRunApp: Record<keyof AuthOptionsCarrier, keyof AppRuntimeAuthOptions> = {
      passwordReset: "passwordReset",
      emailVerification: "emailVerification",
      accountUnlock: "accountUnlock",
      accountLockout: "accountLockout",
      signup: "signup",
      signupConsent: "signupConsent",
      invite: "invite",
      loginMethods: "loginMethods",
      loginCode: "loginCode",
      loginLink: "loginLink",
    };
    expect(buildComposeAuthOptions(auth)).toEqual(auth);
    expect(Object.keys(takenByRunApp).sort()).toEqual(Object.keys(auth).sort());
  });

  test("leaves the signup consent out when the app sets none", () => {
    const options = buildComposeAuthOptions({ signup: { appUrl: "https://app.example/signup" } });
    expect(options).toBeDefined();
    expect(options && "signupConsent" in options).toBe(false);
  });
});
