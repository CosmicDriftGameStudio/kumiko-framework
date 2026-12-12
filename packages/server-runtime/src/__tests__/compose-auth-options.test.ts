import { describe, expect, test } from "bun:test";
import { buildComposeAuthOptions } from "../compose-auth-options.ts";

describe("buildComposeAuthOptions", () => {
  test("passes the signup consent through to the auth feature", () => {
    const signupConsent = { notificationTypes: ["app:notify:offers"] } as const;
    const options = buildComposeAuthOptions({
      signup: { appUrl: "https://app.example/signup" },
      signupConsent,
    });
    expect(options?.signupConsent).toEqual(signupConsent);
  });

  test("leaves the signup consent out when the app sets none", () => {
    const options = buildComposeAuthOptions({ signup: { appUrl: "https://app.example/signup" } });
    expect(options).toBeDefined();
    expect(options && "signupConsent" in options).toBe(false);
  });
});
