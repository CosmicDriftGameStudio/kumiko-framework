import { afterEach, describe, expect, test } from "bun:test";
import {
  jsonResponse,
  restoreFetch,
  sentBody,
  stubFetch,
  stubOfflineFetch,
} from "../../../shared/__tests__/fetch-test-utils.ts";
import {
  acceptInviteSignedIn,
  acceptInviteWithLogin,
  acceptInviteWithNewAccount,
  confirmAccountUnlock,
  fetchInviteInfo,
  fetchSignupRegistrationStatus,
  type InviteAccepted,
  logout,
  requestAccountUnlock,
  requestPasswordReset,
  resetPassword,
  verifyEmail,
} from "../static-account.ts";
import {
  csrfHeaderFromCookie,
  dispatchQuery,
  dispatchWrite,
  hrefWithoutUrlToken,
  isSignedOutFailure,
  postJson,
  readUrlToken,
  type StaticFailure,
  type StaticResult,
} from "../static-client.ts";

const DONE: StaticResult<undefined> = { kind: "success", data: undefined };

const failure = (reason: string): StaticFailure => ({ kind: "failure", reason });

const errorResponse = (status: number, error: unknown) => jsonResponse({ error }, { status });

const validationError = (...paths: readonly string[]) =>
  errorResponse(400, {
    code: "validation_error",
    details: { fields: paths.map((path) => ({ path })) },
  });

afterEach(restoreFetch);

describe("CSRF header", () => {
  test.each<[string, Record<string, string>]>([
    ["a=1; kumiko_csrf=abc%20d; b=2", { "X-CSRF-Token": "abc d" }],
    ["__Host-kumiko_csrf=host", { "X-CSRF-Token": "host" }],
    ["not_kumiko_csrf=x; kumiko_csrf=", {}],
    ["", {}],
    ["kumiko_csrf=%E0%A4%A", {}],
  ])("cookie %j → %j", (cookie, header) => {
    expect(csrfHeaderFromCookie(cookie)).toEqual(header);
  });

  test("a broken cookie does not turn the request into a network failure", async () => {
    Reflect.set(globalThis, "document", { cookie: "kumiko_csrf=%E0%A4%A" });
    const seen = stubFetch(() => jsonResponse({ isSuccess: true }));

    expect((await postJson("/api/x", {})).kind).toBe("success");
    expect(seen[0]?.init?.headers).toEqual({ "Content-Type": "application/json" });
  });
});

describe("isSignedOutFailure", () => {
  test.each(["unauthenticated", "missing_token", "invalid_token", "session_invalid"])(
    "%s means signed out",
    (reason) => {
      expect(isSignedOutFailure({ kind: "failure", reason })).toBe(true);
    },
  );

  test.each(["invalid_credentials", "unknown", "network", "rate_limited"])(
    "%s does not mean signed out",
    (reason) => {
      expect(isSignedOutFailure({ kind: "failure", reason })).toBe(false);
    },
  );

  test("a success is not signed out", () => {
    expect(isSignedOutFailure({ kind: "success", data: undefined })).toBe(false);
  });
});

describe("postJson", () => {
  test("posts same-origin with the locale header, anonymously without a CSRF header", async () => {
    const seen = stubFetch(() => jsonResponse({ isSuccess: true }));

    expect(await postJson("/api/x", { a: 1 }, { locale: "de" })).toEqual({
      kind: "success",
      data: { isSuccess: true },
    });
    expect(seen[0]?.url).toBe("/api/x");
    expect(seen[0]?.init).toMatchObject({ method: "POST", credentials: "same-origin" });
    expect(seen[0]?.init?.headers).toEqual({
      "Content-Type": "application/json",
      "X-Locale": "de",
    });
    expect(sentBody(seen[0])).toEqual({ a: 1 });
  });

  test("a network error becomes the network failure, never an exception", async () => {
    stubOfflineFetch();
    expect(await postJson("/api/x", {})).toEqual(failure("network"));
  });

  test.each<[string, () => Response, StaticFailure]>([
    [
      "a structured error yields its detail reason and message",
      () =>
        errorResponse(422, {
          code: "unprocessable",
          message: "nope",
          details: { reason: "invalid_reset_token" },
        }),
      { ...failure("invalid_reset_token"), message: "nope" },
    ],
    [
      "a string error is the reason",
      () => errorResponse(400, "invalid_body"),
      failure("invalid_body"),
    ],
    [
      "an unreadable error body is unknown",
      () => new Response("<html>", { status: 502 }),
      failure("unknown"),
    ],
    [
      "a 401 without a usable code is unauthenticated",
      () => new Response("", { status: 401 }),
      failure("unauthenticated"),
    ],
    [
      "a coded 401 keeps its reason",
      () => errorResponse(401, "session_invalid"),
      failure("session_invalid"),
    ],
    [
      "a validation error only on token is the malformed-token reason",
      () => validationError("token"),
      failure("malformed_token"),
    ],
    [
      "a validation error on other fields keeps its code",
      () => validationError("token", "newPassword"),
      failure("validation_error"),
    ],
    [
      "429 reads Retry-After",
      () => new Response("{}", { status: 429, headers: { "Retry-After": "42" } }),
      { ...failure("rate_limited"), retryAfterSeconds: 42 },
    ],
    [
      "429 falls back to the wait in the body",
      () => errorResponse(429, { details: { retryAfterSeconds: 7 } }),
      { ...failure("rate_limited"), retryAfterSeconds: 7 },
    ],
    [
      "a 200 envelope with isSuccess false is a failure",
      () => jsonResponse({ isSuccess: false, error: { code: "boom" } }),
      failure("boom"),
    ],
  ])("%s", async (_label, respond, expected) => {
    stubFetch(respond);
    expect(await postJson("/api/x", {})).toEqual(expected);
  });
});

describe("dispatchWrite and dispatchQuery", () => {
  test("write posts the envelope to /api/write and unwraps data", async () => {
    const seen = stubFetch(() => jsonResponse({ isSuccess: true, data: { kept: true } }));

    expect(await dispatchWrite("f:write:x", { token: "t" })).toEqual({
      kind: "success",
      data: { kept: true },
    });
    expect(seen[0]?.url).toBe("/api/write");
    expect(sentBody(seen[0])).toEqual({ type: "f:write:x", payload: { token: "t" } });
  });

  test("query posts to /api/query and unwraps data", async () => {
    const seen = stubFetch(() => jsonResponse({ data: { enabled: true } }));

    expect(await dispatchQuery("f:query:x", {})).toEqual({
      kind: "success",
      data: { enabled: true },
    });
    expect(seen[0]?.url).toBe("/api/query");
  });
});

describe("url token", () => {
  test.each([
    ["https://a.test/p?token=q%2B1&x=1", "query", "q+1"],
    ["https://a.test/p#token=f1&x=1", "fragment", "f1"],
    ["https://a.test/p?token=q", "fragment", ""],
    ["https://a.test/p", "query", ""],
  ] as const)("in %s the %s holds %j", (href, source, token) => {
    expect(readUrlToken(href, source)).toBe(token);
  });

  test.each([
    ["https://a.test/p?token=q&lang=de#top", "query", "https://a.test/p?lang=de#top"],
    ["https://a.test/p?token=q", "query", "https://a.test/p"],
    ["https://a.test/p?x=1#token=f&y=2", "fragment", "https://a.test/p?x=1#y=2"],
    ["https://a.test/p?x=1#token=f", "fragment", "https://a.test/p?x=1"],
    ["https://a.test/p?x=1", "query", "https://a.test/p?x=1"],
  ] as const)("removing it from %s (%s) leaves %s", (href, source, cleaned) => {
    expect(hrefWithoutUrlToken(href, source)).toBe(cleaned);
  });
});

describe("fetchSignupRegistrationStatus", () => {
  test("reads enabled from the anonymous status query", async () => {
    const seen = stubFetch(() => jsonResponse({ data: { enabled: false } }));

    expect(await fetchSignupRegistrationStatus()).toEqual({
      kind: "success",
      data: { enabled: false },
    });
    expect(sentBody(seen[0])).toEqual({
      type: "auth-email-password:query:signup-registration-status",
      payload: {},
    });
  });

  test("an unexpected body is a failure", async () => {
    stubFetch(() => jsonResponse({ data: { enabled: "yes" } }));
    expect(await fetchSignupRegistrationStatus()).toEqual(failure("unexpected_response"));
  });
});

describe("password reset, e-mail verification, account unlock and logout", () => {
  test.each<[string, () => Promise<StaticResult<undefined>>, string, object]>([
    [
      "requestPasswordReset",
      () => requestPasswordReset("a@b.de", { locale: "de", returnTo: "/app/home" }),
      "request-password-reset",
      { email: "a@b.de", returnTo: "/app/home" },
    ],
    [
      "requestPasswordReset with an unsafe returnTo",
      () => requestPasswordReset("a@b.de", { returnTo: "//evil.example" }),
      "request-password-reset",
      { email: "a@b.de" },
    ],
    [
      "resetPassword",
      () => resetPassword("t1", "new-pass-123"),
      "reset-password",
      { token: "t1", newPassword: "new-pass-123" },
    ],
    ["verifyEmail", () => verifyEmail("t2"), "verify-email", { token: "t2" }],
    [
      "requestAccountUnlock",
      () => requestAccountUnlock("a@b.de", { locale: "de" }),
      "request-account-unlock",
      { email: "a@b.de" },
    ],
    [
      "confirmAccountUnlock",
      () => confirmAccountUnlock("tok"),
      "confirm-account-unlock",
      { token: "tok" },
    ],
    ["logout", () => logout({ locale: "de" }), "logout", {}],
  ])("%s posts its payload to its route", async (_label, call, route, body) => {
    const seen = stubFetch(() => jsonResponse({ isSuccess: true }));

    expect(await call()).toEqual(DONE);
    expect(seen[0]?.url).toBe(`/api/auth/${route}`);
    expect(sentBody(seen[0])).toEqual(body);
  });

  test.each([
    ["requestPasswordReset", requestPasswordReset],
    ["requestAccountUnlock", requestAccountUnlock],
  ])("%s sends the page locale", async (_label, request) => {
    const seen = stubFetch(() => jsonResponse({ isSuccess: true }));
    await request("a@b.de", { locale: "de" });
    expect(seen[0]?.init?.headers).toMatchObject({ "X-Locale": "de" });
  });

  test.each<[string, () => Promise<StaticResult<undefined>>, string]>([
    ["reset", () => resetPassword("bad", "new-pass-123"), "invalid_reset_token"],
    ["unlock", () => confirmAccountUnlock("bad"), "invalid_unlock_token"],
  ])("a rejected %s token fails with the server's reason", async (_label, call, reason) => {
    stubFetch(() => errorResponse(422, { code: "unprocessable", details: { reason } }));
    expect(await call()).toEqual(failure(reason));
  });
});

describe("invitations", () => {
  test("fetchInviteInfo returns the address, hasAccount, the role and the names", async () => {
    const seen = stubFetch(() =>
      jsonResponse({ email: "i@x.de", hasAccount: true, role: "Editor", companyName: "Acme" }),
    );

    expect(await fetchInviteInfo("t")).toEqual({
      kind: "success",
      data: { email: "i@x.de", hasAccount: true, role: "Editor", companyName: "Acme" },
    });
    expect(seen[0]?.url).toBe("/api/auth/invite-info");
  });

  test("fetchInviteInfo rejects a malformed body", async () => {
    stubFetch(() => jsonResponse({ email: 1 }));
    expect(await fetchInviteInfo("t")).toMatchObject({ kind: "failure" });
  });

  test("each accept branch posts its own route and payload", async () => {
    const seen = stubFetch(() => jsonResponse({ tenantId: "ten", role: "Editor" }));
    await acceptInviteSignedIn("t");
    await acceptInviteWithLogin("t", "a@b.de", "pw");
    await acceptInviteWithNewAccount("t", "pw");

    expect(seen.map((request) => request.url)).toEqual([
      "/api/auth/invite-accept",
      "/api/auth/invite-accept-with-login",
      "/api/auth/invite-signup-complete",
    ]);
    expect(sentBody(seen[1])).toEqual({ token: "t", email: "a@b.de", password: "pw" });
    expect(sentBody(seen[2])).toEqual({ token: "t", password: "pw" });
  });

  test.each<[string, object, InviteAccepted]>([
    [
      "the session roles and a safe landing path",
      { user: { roles: ["Editor", "Member"] }, landingPath: "/ten/home" },
      {
        status: "accepted",
        tenantId: "ten",
        roles: ["Editor", "Member"],
        landingPath: "/ten/home",
      },
    ],
    [
      "the invited role and no unsafe landing path",
      { landingPath: "https://evil.example" },
      { status: "accepted", tenantId: "ten", roles: ["Editor"] },
    ],
  ])("accepted carries the tenant, %s", async (_label, answer, data) => {
    stubFetch(() => jsonResponse({ tenantId: "ten", role: "Editor", ...answer }));
    expect(await acceptInviteWithNewAccount("t", "pw")).toEqual({ kind: "success", data });
  });

  test.each<[string, object]>([
    ["an MFA gate", { mfaRequired: true }],
    ["an MFA setup gate", { mfaSetupRequired: true, preauthSetupToken: "p" }],
  ])("%s answers 200 without a tenant: mfa-pending", async (_label, answer) => {
    stubFetch(() => jsonResponse(answer));
    expect(await acceptInviteWithLogin("t", "a@b.de", "pw")).toEqual({
      kind: "success",
      data: { status: "mfa-pending" },
    });
  });

  test("a 200 without tenant and without an MFA marker is an unexpected response", async () => {
    stubFetch(() => jsonResponse({}));
    expect(await acceptInviteWithLogin("t", "a@b.de", "pw")).toEqual(
      failure("unexpected_response"),
    );
  });

  test("a bad invitation is a failure", async () => {
    stubFetch(() => errorResponse(422, { code: "invalid_invite_token" }));
    expect(await acceptInviteWithNewAccount("t", "pw")).toEqual(failure("invalid_invite_token"));
  });
});
