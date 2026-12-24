import { describe, expect, test } from "bun:test";
import { APP_BASE_URL_ENV, resolveAuthPublicOrigin } from "../resolve-auth-public-origin.ts";
import { type RunProdAppAuthOptions, resolveAuthMail } from "../run-prod-app.ts";

const APP = "https://app.example.com";
const SMTP = { SMTP_HOST: "localhost" };
const customReset = { appUrl: "https://custom.example.com/pw" };
const mailWithSecret = { baseUrl: APP, hmacSecret: "mail-only-secret" };

function resolveMail(
  auth: Omit<RunProdAppAuthOptions, "admin">,
  env: Record<string, string> = SMTP,
) {
  const admin: RunProdAppAuthOptions["admin"] = {
    email: "admin@example.com",
    password: "pw-long-enough",
    displayName: "Admin",
    memberships: [],
  };
  return resolveAuthMail<RunProdAppAuthOptions>({ admin, ...auth }, "jwt-secret", env);
}

describe("resolveAuthMail", () => {
  test("a mail block wires every flow with its default path and the call-site secret", () => {
    const out = resolveMail({ mail: { baseUrl: APP, appName: "Test" } });
    expect(out.passwordReset?.appUrl).toBe(`${APP}/reset-password`);
    expect(out.emailVerification?.appUrl).toBe(`${APP}/verify-email`);
    expect(out.signup?.appUrl).toBe(`${APP}/signup/complete`);
    expect(out.invite?.appUrl).toBe(`${APP}/invite/accept`);
    expect(out.accountUnlock?.appUrl).toBe(`${APP}/unlock-account`);
    expect(out.passwordReset?.hmacSecret).toBe("jwt-secret");
    expect(out.accountUnlock?.hmacSecret).toBe("jwt-secret");
  });

  test.each<[string, Omit<RunProdAppAuthOptions, "admin">, Record<string, string>]>([
    ["no mail block", {}, SMTP],
    ["a mail block without SMTP_HOST", { mail: { baseUrl: APP } }, {}],
  ])("%s leaves the flows unwired", (_case, auth, env) => {
    const out = resolveMail(auth, env);
    expect(out.passwordReset).toBeUndefined();
    expect(out.signup).toBeUndefined();
    expect(out.accountUnlock).toBeUndefined();
  });

  test("an explicit flow wins over the mail default, the other flows keep theirs", () => {
    const out = resolveMail({
      mail: { baseUrl: APP },
      passwordReset: { ...customReset, hmacSecret: "h" },
    });
    expect(out.passwordReset?.appUrl).toBe(customReset.appUrl);
    expect(out.signup?.appUrl).toBe(`${APP}/signup/complete`);
  });

  test("a paths override only affects the named path", () => {
    const out = resolveMail({ mail: { baseUrl: APP, paths: { resetPassword: "/pw" } } });
    expect(out.passwordReset?.appUrl).toBe(`${APP}/pw`);
    expect(out.emailVerification?.appUrl).toBe(`${APP}/verify-email`);
  });

  test("a function path yields a locale-aware appUrl, still signed with the secret", () => {
    const resetPassword = (locale: string) =>
      locale === "de" ? "/de/reset-password" : "/reset-password";
    const out = resolveMail({ mail: { baseUrl: APP, paths: { resetPassword } } });
    const appUrl = out.passwordReset?.appUrl;
    if (typeof appUrl !== "function") throw new Error("expected a locale-aware appUrl function");
    expect(appUrl("de")).toBe(`${APP}/de/reset-password`);
    expect(appUrl("en")).toBe(`${APP}/reset-password`);
    expect(out.passwordReset?.hmacSecret).toBe("jwt-secret");
  });

  test("mail.hmacSecret replaces the call-site secret of the default flows", () => {
    const out = resolveMail({ mail: mailWithSecret });
    expect(out.passwordReset?.hmacSecret).toBe("mail-only-secret");
    expect(out.emailVerification?.hmacSecret).toBe("mail-only-secret");
  });

  test("explicit flows without a secret keep their URL and take mail.hmacSecret", () => {
    const out = resolveMail({
      mail: mailWithSecret,
      passwordReset: customReset,
      emailVerification: { appUrl: "https://custom.example.com/verify" },
      accountUnlock: { appUrl: "https://custom.example.com/unlock" },
    });
    expect(out.passwordReset?.appUrl).toBe(customReset.appUrl);
    expect(out.accountUnlock?.appUrl).toBe("https://custom.example.com/unlock");
    expect(out.passwordReset?.hmacSecret).toBe("mail-only-secret");
    expect(out.emailVerification?.hmacSecret).toBe("mail-only-secret");
    expect(out.accountUnlock?.hmacSecret).toBe("mail-only-secret");
  });

  test.each<[string, Omit<RunProdAppAuthOptions, "admin">, Record<string, string>, string]>([
    [
      "its own secret over mail.hmacSecret",
      { mail: mailWithSecret, passwordReset: { ...customReset, hmacSecret: "app-own-secret" } },
      SMTP,
      "app-own-secret",
    ],
    ["the call-site secret without a mail block", { passwordReset: customReset }, {}, "jwt-secret"],
    [
      "mail.hmacSecret even when SMTP_HOST is unset",
      { mail: mailWithSecret, passwordReset: customReset },
      {},
      "mail-only-secret",
    ],
  ])("an explicit passwordReset signs with %s", (_case, auth, env, secret) => {
    expect(resolveMail(auth, env).passwordReset?.hmacSecret).toBe(secret);
  });
});

describe("resolveAuthPublicOrigin", () => {
  function resolveOrigin(
    auth: Parameters<typeof resolveAuthPublicOrigin>[0],
    env: Record<string, string>,
  ) {
    const warnings: string[] = [];
    const origin = resolveAuthPublicOrigin(auth, { NODE_ENV: "production", ...env }, (message) =>
      warnings.push(message),
    );
    return { origin, warnings };
  }

  test("the auth mail base URL wins over APP_BASE_URL, path and case dropped", () => {
    expect(
      resolveOrigin(
        { mail: { baseUrl: "https://App.Example.eu/admin/" } },
        { [APP_BASE_URL_ENV]: "https://other.example.eu" },
      ),
    ).toStrictEqual({ origin: "https://app.example.eu", warnings: [] });
  });

  test("falls back to APP_BASE_URL when no mail block is configured", () => {
    const { origin } = resolveOrigin({}, { [APP_BASE_URL_ENV]: "https://a.example.eu" });
    expect(origin).toBe("https://a.example.eu");
  });

  test.each<[string, Parameters<typeof resolveAuthPublicOrigin>[0]]>([
    ["an explicit allowlist", { allowedOrigins: ["https://b.example.eu"] }],
    ["the opt-out", { unsafeSkipOriginCheck: true }],
  ])("%s leaves the derived default out", (_case, auth) => {
    const { origin } = resolveOrigin(auth, { [APP_BASE_URL_ENV]: "https://a.example.eu" });
    expect(origin).toBeUndefined();
  });

  test.each<[string, Record<string, string>]>([
    ["no URL", {}],
    ["an unparsable URL", { [APP_BASE_URL_ENV]: "app.example.eu" }],
  ])("production with %s warns that the guard is off, without throwing", (_case, env) => {
    expect(resolveOrigin({}, env)).toStrictEqual({
      origin: undefined,
      warnings: [expect.stringContaining("Origin guard is OFF")],
    });
  });

  test("stays quiet outside production", () => {
    expect(resolveOrigin({}, { NODE_ENV: "test" }).warnings).toEqual([]);
  });
});
