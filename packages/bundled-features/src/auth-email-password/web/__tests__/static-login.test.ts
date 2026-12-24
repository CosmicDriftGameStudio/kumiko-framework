import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  jsonResponse,
  restoreFetch,
  stubFetch,
} from "../../../shared/__tests__/fetch-test-utils.ts";
import {
  appReturnPath,
  forgotPasswordHref,
  loginWithPassword,
  marketingLoginUrl,
  mfaChallengeFactor,
  postLoginPath,
  resendMfaEmailCode,
  type StaticAuthResult,
  verifyMfaCode,
} from "../static-login.ts";

type StaticAuthFailure = Extract<StaticAuthResult, { kind: "failure" }>;

const failure = (reason: string): StaticAuthFailure => ({ kind: "failure", reason });

const JSON_HEADERS = { "Content-Type": "application/json" };

const signedIn = (extras: object = {}): Response =>
  jsonResponse({ isSuccess: true, token: "t", user: { id: "u" }, ...extras });

const refused = (status: number, error: unknown) =>
  jsonResponse({ isSuccess: false, error }, { status });

const rateLimited = (retryAfter: string) =>
  new Response("", { status: 429, headers: { "Retry-After": retryAfter } });

function offline(): never {
  throw new TypeError("offline");
}

afterEach(restoreFetch);

const isAppPath = (pathname: string) => pathname === "/app" || pathname.startsWith("/app/");

describe("loginWithPassword", () => {
  test("posts the same request shape as the SPA login, without a CSRF header", async () => {
    const seen = stubFetch(signedIn);
    await loginWithPassword("a@b.de", "pw");

    expect(seen[0]?.url).toBe("/api/auth/login");
    expect(seen[0]?.init).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      body: JSON.stringify({ email: "a@b.de", password: "pw" }),
    });
    expect(seen[0]?.init?.headers).toEqual(JSON_HEADERS);
  });

  test.each<[string, () => Response, StaticAuthResult]>([
    [
      "success with the landing path the server sent",
      () => signedIn({ landingPath: "/app/x" }),
      { kind: "success", landingPath: "/app/x" },
    ],
    ["success without a landing path", signedIn, { kind: "success" }],
    [
      "an MFA-enrolled user gets the challenge token",
      () => jsonResponse({ isSuccess: true, mfaRequired: true, challengeToken: "c1" }),
      { kind: "mfa-challenge", challengeToken: "c1" },
    ],
    [
      "the setup-required flag",
      () => jsonResponse({ isSuccess: true, mfaSetupRequired: true, preauthSetupToken: "p" }),
      { kind: "mfa-setup-required" },
    ],
    [
      "the setup-required reason",
      () => refused(403, { code: "x", details: { reason: "mfa_setup_required" } }),
      { kind: "mfa-setup-required" },
    ],
    [
      "a failure keeps the structured reason and the lockout countdown",
      () =>
        refused(403, {
          code: "forbidden",
          details: { reason: "account_locked", retryAfterSeconds: 90 },
        }),
      { ...failure("account_locked"), retryAfterSeconds: 90 },
    ],
    ["a string error", () => refused(400, "invalid_body"), failure("invalid_body")],
    [
      "429 reads Retry-After",
      () => rateLimited("30"),
      { ...failure("rate_limited"), retryAfterSeconds: 30 },
    ],
    ["429 with an unusable Retry-After", () => rateLimited("soon"), failure("rate_limited")],
    ["a network error", offline, failure("network")],
    [
      "a non-JSON body",
      () => new Response("<html>502</html>", { status: 502 }),
      failure("login_failed"),
    ],
  ])("%s", async (_label, respond, expected) => {
    stubFetch(respond);
    expect(await loginWithPassword("a", "b")).toEqual(expected);
  });
});

describe("verifyMfaCode", () => {
  test("posts challengeToken and code to the MFA verify route", async () => {
    const seen = stubFetch(signedIn);

    expect(await verifyMfaCode("c1", "123456")).toEqual({ kind: "success" });
    expect(seen[0]?.url).toBe("/api/auth/mfa/verify");
    expect(seen[0]?.init?.body).toBe(JSON.stringify({ challengeToken: "c1", code: "123456" }));
    expect(seen[0]?.init?.headers).toEqual(JSON_HEADERS);
  });

  test.each<[string, () => Response, StaticAuthResult]>([
    [
      "success with a landing path",
      () => signedIn({ landingPath: "/app" }),
      { kind: "success", landingPath: "/app" },
    ],
    ["a wrong code", () => refused(401, { code: "invalid_code" }), failure("invalid_code")],
    ["429", () => rateLimited("5"), { ...failure("rate_limited"), retryAfterSeconds: 5 }],
    ["a network error", offline, failure("network")],
    ["a non-JSON body", () => new Response("nope", { status: 500 }), failure("mfa_verify_failed")],
  ])("%s", async (_label, respond, expected) => {
    stubFetch(respond);
    expect(await verifyMfaCode("c", "1")).toEqual(expected);
  });
});

test.each<[string, (locale?: string) => Promise<unknown>]>([
  ["loginWithPassword", (locale) => loginWithPassword("a@b.de", "pw", locale ? { locale } : {})],
  ["resendMfaEmailCode", (locale) => resendMfaEmailCode("c1", locale ? { locale } : {})],
])("%s sends the page locale as X-Locale only when given", async (_name, send) => {
  const seen = stubFetch(signedIn);
  await send("es");
  await send();
  expect(seen.map((request) => request.init?.headers)).toEqual([
    { ...JSON_HEADERS, "X-Locale": "es" },
    JSON_HEADERS,
  ]);
});

describe("appReturnPath", () => {
  test("accepts an app path with query and hash", () => {
    expect(appReturnPath("/app/x?a=1#h", isAppPath)).toBe("/app/x?a=1#h");
  });

  test.each([
    ["protocol-relative host", "//evil.example/app"],
    ["backslash host", "/\\evil.example"],
    ["control character", "/app/x\n"],
    ["dot segment", "/app/../admin"],
    ["encoded dot segment", "/app/%2e%2e/admin"],
    ["non-app path", "/pricing"],
    ["absolute url", "https://evil.example/app"],
    ["non-string", 42],
  ])("rejects %s", (_name, candidate) => {
    expect(appReturnPath(candidate, isAppPath)).toBeNull();
  });
});

describe("postLoginPath", () => {
  test.each<[string, string, string | undefined, string]>([
    ["a valid next beats the landing path", "?next=%2Fapp%2Fa%3Fx%3D1", "/app/l", "/app/a?x=1"],
    ["a non-app next falls through to the landing path", "?next=%2Fpricing", "/app/l", "/app/l"],
    ["an unsafe next falls through to the landing path", "?next=%2F%2Fevil", "/app/l", "/app/l"],
    ["an unsafe landing path falls through to the fallback", "", "//evil", "/app"],
    ["a non-app landing path falls through to the fallback", "", "/pricing", "/app"],
    ["a missing landing path falls through to the fallback", "", undefined, "/app"],
  ])("%s", (_label, search, landingPath, expected) => {
    expect(postLoginPath({ isAppPath, fallbackPath: "/app", search, landingPath })).toBe(expected);
  });
});

test.each([
  ["forwards a valid next as returnTo", "?next=%2Fapp%2Fa", "/forgot?returnTo=%2Fapp%2Fa"],
  ["stays alone without a next", "", "/forgot"],
  ["stays alone with a non-app next", "?next=%2Fpricing", "/forgot"],
])("forgotPasswordHref %s", (_label, search, expected) => {
  expect(forgotPasswordHref("/forgot", search, isAppPath)).toBe(expected);
});

describe("marketingLoginUrl", () => {
  const build = marketingLoginUrl({
    localePaths: { default: "/login", byLocale: { de: "/de/login" } },
    isAppPath,
  });

  test.each([
    ["appends the app return path as next", "en", "/app/x?a=1", "/login?next=%2Fapp%2Fx%3Fa%3D1"],
    ["picks the path by locale prefix", "de-DE", "/app/x", "/de/login?next=%2Fapp%2Fx"],
    ["ignores the locale's case", "DE", "/app/x", "/de/login?next=%2Fapp%2Fx"],
    ["falls back to the default path", "fr", "/app/x", "/login?next=%2Fapp%2Fx"],
    ["drops the hash", "en", "/app/x#section", "/login?next=%2Fapp%2Fx"],
    ["never bounces the login page to itself", "en", "/de/login/?next=%2Fapp", "/de/login/"],
    ["keeps another locale's login path", "de", "/login", "/login"],
    ["ignores a non-app return path", "en", "/pricing", "/login"],
    ["ignores an unsafe return path", "de", "//evil", "/de/login"],
  ])("%s", (_label, locale, returnPath, expected) => {
    expect(build(locale, returnPath)).toBe(expected);
  });
});

describe("mfaChallengeFactor", () => {
  test("asks the anonymous challenge-info query and returns the active factor", async () => {
    const seen = stubFetch(() =>
      jsonResponse({ data: { method: "email", maskedEmail: "a***@b.de" } }),
    );

    expect(await mfaChallengeFactor("c1")).toBe("email");
    expect(seen[0]?.url).toBe("/api/query");
    expect(seen[0]?.init?.body).toBe(
      JSON.stringify({
        type: "auth-mfa:query:challenge-info",
        payload: { challengeToken: "c1" },
      }),
    );
  });

  test.each<[string, () => Response, "totp" | undefined]>([
    ["a totp challenge answers totp", () => jsonResponse({ data: { method: "totp" } }), "totp"],
    ["an unusable token", () => jsonResponse({ data: { method: null } }), undefined],
    ["a server error", () => jsonResponse({ error: "boom" }, { status: 500 }), undefined],
    ["a network failure", offline, undefined],
  ])("%s", async (_label, respond, factor) => {
    stubFetch(respond);
    expect(await mfaChallengeFactor("c1")).toBe(factor);
  });
});

describe("resendMfaEmailCode", () => {
  test("posts the resend handler anonymously and returns the replacement challenge", async () => {
    const seen = stubFetch(() =>
      jsonResponse({ isSuccess: true, data: { challengeToken: "c2", maskedEmail: "a***@b.de" } }),
    );

    expect(await resendMfaEmailCode("c1")).toEqual({
      kind: "resent",
      challengeToken: "c2",
      maskedEmail: "a***@b.de",
    });
    expect(seen[0]?.url).toBe("/api/write");
    expect(seen[0]?.init?.headers).toEqual(JSON_HEADERS);
    expect(seen[0]?.init?.body).toBe(
      JSON.stringify({
        type: "auth-mfa:write:email-challenge-resend",
        payload: { challengeToken: "c1" },
      }),
    );
  });

  test.each<[string, () => Response, StaticAuthFailure]>([
    [
      "a rate limit reports the wait",
      () => rateLimited("42"),
      { ...failure("rate_limited"), retryAfterSeconds: 42 },
    ],
    [
      "an unexplained refusal falls back to the verify failure reason",
      () => jsonResponse({}, { status: 500 }),
      failure("mfa_verify_failed"),
    ],
    [
      "an answer without the new challenge",
      () => jsonResponse({ isSuccess: true, data: {} }),
      failure("mfa_verify_failed"),
    ],
  ])("%s", async (_label, respond, expected) => {
    stubFetch(respond);
    expect(await resendMfaEmailCode("c1")).toEqual(expected);
  });
});

describe("static-login import surface", () => {
  test("imports only pure sibling modules", () => {
    const dir = new URL("..", import.meta.url);
    const sources = ["static-login.ts", "static-client.ts", "login-failure.ts", "login-url.ts"].map(
      (file) => readFileSync(new URL(file, dir), "utf8"),
    );
    const specifiers = sources.flatMap((source) =>
      [...source.matchAll(/^(?:import|export)[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]),
    );
    const allowed = new Set([
      "../../auth-foundation/web/index.ts",
      "./login-failure.ts",
      "./login-url.ts",
      "./return-path.ts",
      "./static-client.ts",
      "@cosmicdrift/kumiko-types/session-cookies",
      "@cosmicdrift/kumiko-types/type-guards",
    ]);
    expect(specifiers.filter((s) => !allowed.has(s ?? ""))).toStrictEqual([]);
  });
});
