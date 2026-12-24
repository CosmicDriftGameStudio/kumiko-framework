import { afterEach, describe, expect, test } from "bun:test";
import { CSRF_HEADER_NAME } from "@cosmicdrift/kumiko-renderer/live";
import {
  AuthRequestError,
  confirmAccountUnlock,
  confirmEmailChange,
  confirmSignup,
  csrfHeader,
  fetchCurrentUser,
  fetchTenants,
  login,
  loginWithCode,
  logout,
  requestAccountUnlock,
  requestEmailVerification,
  requestPasswordReset,
  requestSignup,
  resetPassword,
  switchTenant,
  verifyEmail,
} from "../auth-client.ts";
import { emailPasswordClient } from "../client-plugin.ts";
import { STATIC_NETWORK_REASON } from "../static-client.ts";
import {
  answerWith,
  emptyResponse,
  installFetchMock,
  jsonResponse,
  networkFailure,
} from "./fetch-mock.ts";

const CSRF_TOKEN = "csrf-test-token";

type Respond = () => Response;

function withCsrfDocument(): void {
  (globalThis as { document?: { cookie: string } }).document = {
    cookie: `kumiko_csrf=${CSRF_TOKEN}`,
  };
}

function withoutCsrfDocument(): void {
  delete (globalThis as { document?: { cookie: string } }).document;
}

installFetchMock();

afterEach(() => {
  withoutCsrfDocument();
});

describe("csrfHeader", () => {
  test("returns CSRF header when kumiko_csrf cookie is present", () => {
    withCsrfDocument();
    expect(csrfHeader()).toEqual({ [CSRF_HEADER_NAME]: CSRF_TOKEN });
  });

  test("returns empty object when no CSRF cookie", () => {
    withoutCsrfDocument();
    expect(csrfHeader()).toEqual({});
  });
});

describe("login", () => {
  type LoginResult = Awaited<ReturnType<typeof login>>;
  const failure = (reason: string): LoginResult => ({ kind: "failure", error: { reason } });
  const session = { token: "jwt-1", user: { id: "u1", tenantId: "t1", roles: ["Admin"] } };

  test.each<[string, Respond, LoginResult]>([
    ["HTTP 429 → rate_limited", emptyResponse(429), failure("rate_limited")],
    [
      "success → token and user",
      () => jsonResponse({ isSuccess: true, ...session }),
      { kind: "success", data: session },
    ],
    [
      "MFA enrolled → mfa-challenge",
      () => jsonResponse({ isSuccess: true, mfaRequired: true, challengeToken: "challenge-abc" }),
      { kind: "mfa-challenge", challengeToken: "challenge-abc" },
    ],
    [
      "MFA enforcement blocks unenrolled user → mfa-setup-required",
      () =>
        jsonResponse({
          isSuccess: true,
          mfaSetupRequired: true,
          preauthSetupToken: "setup-token-value",
        }),
      { kind: "mfa-setup-required", preauthSetupToken: "setup-token-value" },
    ],
    [
      "mfaSetupRequired without preauthSetupToken → explicit failure",
      () => jsonResponse({ isSuccess: true, mfaSetupRequired: true }),
      failure("mfa_setup_required"),
    ],
    [
      "string error → reason from string",
      () => jsonResponse({ isSuccess: false, error: "invalid_credentials" }),
      failure("invalid_credentials"),
    ],
    [
      "structured error → reason, message, retryAfterSeconds from details",
      () =>
        jsonResponse({
          isSuccess: false,
          error: {
            code: "login_failed",
            message: "Account locked",
            details: { reason: "account_locked", retryAfterSeconds: 300 },
          },
        }),
      {
        kind: "failure",
        error: { reason: "account_locked", message: "Account locked", retryAfterSeconds: 300 },
      },
    ],
    [
      "structured error without details.reason → error.code",
      () => jsonResponse({ isSuccess: false, error: { code: "no_membership" } }),
      failure("no_membership"),
    ],
    ["no error field → login_failed", () => jsonResponse({}), failure("login_failed")],
    [
      "isSuccess true but missing token/user → login_failed",
      () => jsonResponse({ isSuccess: true }),
      failure("login_failed"),
    ],
    [
      "malformed JSON body → login_failed",
      () => new Response("not json", { status: 200 }),
      failure("login_failed"),
    ],
  ])("%s", async (_case, respond, expected) => {
    answerWith(respond);

    expect(await login({ email: "a@b.c", password: "secret" })).toEqual(expected);
  });
});

describe("loginWithCode", () => {
  test("a rejected fetch resolves to a network failure", async () => {
    answerWith(networkFailure);

    expect(await loginWithCode({ requestId: "request-id-1", code: "123456" })).toMatchObject({
      kind: "failure",
      error: { reason: STATIC_NETWORK_REASON },
    });
  });
});

describe("logout", () => {
  test("POSTs to /api/auth/logout with CSRF header when cookie present", async () => {
    withCsrfDocument();
    const fetchMock = answerWith();

    await logout();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/logout",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        headers: expect.objectContaining({
          "Content-Type": "application/json",
          [CSRF_HEADER_NAME]: CSRF_TOKEN,
        }),
      }),
    );
  });
});

type TokenResult =
  { ok: true } | { ok: false; error: { reason: string; retryAfterSeconds?: number } };
type TokenCall = (arg: string) => Promise<TokenResult>;

const EMAIL = "user@test.com";
const TOKEN = "token-1";

describe.each<[string, TokenCall, string, string]>([
  ["requestPasswordReset", requestPasswordReset, "/api/auth/request-password-reset", EMAIL],
  ["resetPassword", (pw) => resetPassword("tok", pw), "/api/auth/reset-password", TOKEN],
  [
    "requestEmailVerification",
    requestEmailVerification,
    "/api/auth/request-email-verification",
    EMAIL,
  ],
  ["verifyEmail", verifyEmail, "/api/auth/verify-email", TOKEN],
  ["requestAccountUnlock", requestAccountUnlock, "/api/auth/request-account-unlock", EMAIL],
  ["confirmAccountUnlock", confirmAccountUnlock, "/api/auth/confirm-account-unlock", TOKEN],
  ["requestSignup", requestSignup, "/api/auth/signup-request", EMAIL],
])("%s", (_name, call, url, arg) => {
  test("ok → { ok: true }", async () => {
    withCsrfDocument();
    const fetchMock = answerWith();

    expect(await call(arg)).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      url,
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        headers: expect.objectContaining({ [CSRF_HEADER_NAME]: CSRF_TOKEN }),
      }),
    );
  });

  test.each<[string, Respond, { reason: string; retryAfterSeconds?: number }]>([
    [
      "429 → rate_limited with retryAfterSeconds",
      () => jsonResponse({ error: { details: { retryAfterSeconds: 120 } } }, 429),
      { reason: "rate_limited", retryAfterSeconds: 120 },
    ],
    [
      "other failure → reason from details over code",
      () =>
        jsonResponse(
          { error: { code: "validation_failed", details: { reason: "invalid_token" } } },
          422,
        ),
      { reason: "invalid_token" },
    ],
    ["failure without details → unknown", () => jsonResponse({}, 500), { reason: "unknown" }],
    ["network failure → network instead of throwing", networkFailure, { reason: "network" }],
  ])("%s", async (_case, respond, error) => {
    answerWith(respond);

    expect(await call(arg)).toEqual({ ok: false, error });
  });
});

describe("resetPassword", () => {
  test("sends token and newPassword in body", async () => {
    withCsrfDocument();
    const fetchMock = answerWith();

    await resetPassword("reset-tok", "newpass123");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/reset-password",
      expect.objectContaining({
        body: JSON.stringify({ token: "reset-tok", newPassword: "newpass123" }),
      }),
    );
  });
});

describe("confirmSignup", () => {
  test("ok → returns parsed data", async () => {
    withCsrfDocument();
    const data = {
      user: { id: "u1", tenantId: "t1", roles: ["Member"] },
      tenantKey: "acme",
    };
    answerWith(() => jsonResponse(data));

    const res = await confirmSignup("signup-tok", "password123");

    expect(res).toEqual({ ok: true, data: { kind: "signed-in", ...data } });
  });

  test.each<[string, Respond, string]>([
    [
      "failure → parseTokenFailure shape",
      () => jsonResponse({ error: { code: "invalid_signup_token" } }, 422),
      "invalid_signup_token",
    ],
    ["network failure returns a typed failure", networkFailure, "network"],
  ])("%s", async (_case, respond, reason) => {
    answerWith(respond);

    expect(await confirmSignup("bad-tok", "password123")).toEqual({
      ok: false,
      error: { reason },
    });
  });
});

describe("fetchTenants", () => {
  test("401 → null", async () => {
    answerWith(emptyResponse(401));

    expect(await fetchTenants()).toBeNull();
  });

  test("ok → returns tenants and activeTenantId", async () => {
    const body = {
      tenants: [{ tenantId: "t1", roles: ["Admin"], name: "Acme" }],
      activeTenantId: "t1",
    };
    answerWith(() => jsonResponse(body));

    expect(await fetchTenants()).toEqual(body);
  });

  test("non-ok status → throws", async () => {
    answerWith(emptyResponse(500));

    await expect(fetchTenants()).rejects.toThrow("auth/tenants failed: 500");
  });

  test("429 with Retry-After → AuthRequestError carries status + retryAfterSeconds", async () => {
    answerWith(() => new Response(null, { status: 429, headers: { "Retry-After": "7" } }));

    const err = await fetchTenants().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AuthRequestError);
    expect((err as AuthRequestError).status).toBe(429);
    expect((err as AuthRequestError).retryAfterSeconds).toBe(7);
  });

  test("non-ok without Retry-After header → retryAfterSeconds is undefined", async () => {
    answerWith(emptyResponse(500));

    const err = await fetchTenants().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AuthRequestError);
    expect((err as AuthRequestError).retryAfterSeconds).toBeUndefined();
  });
});

describe("switchTenant", () => {
  test("ok → resolves without error", async () => {
    withCsrfDocument();
    const fetchMock = answerWith();

    await switchTenant("tenant-2");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/switch-tenant",
      expect.objectContaining({
        body: JSON.stringify({ tenantId: "tenant-2" }),
        headers: expect.objectContaining({ [CSRF_HEADER_NAME]: CSRF_TOKEN }),
      }),
    );
  });

  test.each<[string, Respond, string]>([
    [
      "!ok → throws with status and body",
      () => jsonResponse({ error: { code: "not_a_member" } }, 403),
      'switch-tenant failed: 403 {"error":{"code":"not_a_member"}}',
    ],
    [
      "!ok with unparseable body → throws with empty object",
      () => new Response("not json", { status: 400 }),
      "switch-tenant failed: 400 {}",
    ],
  ])("%s", async (_case, respond, message) => {
    answerWith(respond);

    await expect(switchTenant("tenant-x")).rejects.toThrow(message);
  });
});

describe("fetchCurrentUser", () => {
  const profile = { id: "u1", email: "a@b.c", displayName: "User" };

  test.each<[string, Respond]>([
    ["401 → null", emptyResponse(401)],
    ["missing data field → null", () => jsonResponse({})],
  ])("%s", async (_case, respond) => {
    answerWith(respond);

    expect(await fetchCurrentUser()).toBeNull();
  });

  test("full profile with locale and roles JSON", async () => {
    withCsrfDocument();
    const user = { id: "u1", email: "user@test.com", displayName: "Test User", locale: "de" };
    answerWith(() => jsonResponse({ data: { ...user, roles: '["SystemAdmin","Support"]' } }));

    expect(await fetchCurrentUser()).toEqual({
      ...user,
      globalRoles: ["SystemAdmin", "Support"],
    });
  });

  test.each<[string, string | string[] | undefined, string[]]>([
    ["undefined roles → empty", undefined, []],
    ["empty roles string → empty", "", []],
    ["invalid JSON roles → empty", "not-json", []],
    ["non-array JSON roles → empty", '{"role":"Admin"}', []],
    ["mixed-type JSON roles → string entries only", '["Admin",1,true]', ["Admin"]],
    ["native array roles (jsonb wire) → kept", ["SystemAdmin"], ["SystemAdmin"]],
  ])("globalRoles: %s", async (_case, roles, globalRoles) => {
    answerWith(() => jsonResponse({ data: { ...profile, roles } }));

    const res = await fetchCurrentUser();

    expect(res?.globalRoles).toEqual(globalRoles);
  });

  test("non-ok status → throws", async () => {
    answerWith(emptyResponse(500));

    await expect(fetchCurrentUser()).rejects.toThrow("user:me failed: 500");
  });
});

describe("confirmEmailChange retryable", () => {
  test.each<[string, Respond, boolean]>([
    [
      "a proxy 503 with an HTML body may be tried again",
      () => new Response("<html>Service Unavailable</html>", { status: 503 }),
      true,
    ],
    [
      "a version conflict leaves the link valid and may be tried again",
      () => jsonResponse({ isSuccess: false, error: { code: "version_conflict" } }, 409),
      true,
    ],
    [
      "a spent or unknown link may not be tried again",
      () => jsonResponse({ isSuccess: false, error: { code: "invalid_verification_token" } }, 422),
      false,
    ],
  ])("%s", async (_case, respond, retryable) => {
    answerWith(respond);

    expect(await confirmEmailChange("tok")).toMatchObject({ ok: false, retryable });
  });
});

describe.each([
  ["auth-email-password:request-password-reset", "/api/auth/request-password-reset"],
  ["auth-email-password:request-email-verification", "/api/auth/request-email-verification"],
])("client action %s", (name, endpoint) => {
  const { clientActions } = emailPasswordClient();
  const runAction = (payload: Record<string, unknown>) => {
    const action = clientActions[name];
    if (action === undefined) throw new Error(`client action ${name} is not registered`);
    return action(payload);
  };

  test("posts the payload email and reports success", async () => {
    const fetchMock = answerWith();

    expect(await runAction({ email: EMAIL })).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      endpoint,
      expect.objectContaining({ body: JSON.stringify({ email: EMAIL }) }),
    );
  });

  test.each([[{}], [{ email: 42 }], [{ email: "" }]])(
    "rejects the payload %p without calling the server",
    async (payload) => {
      const fetchMock = answerWith();

      expect(await runAction(payload)).toEqual({
        ok: false,
        message: "auth.errors.invalidBody",
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  test.each<[string, Respond, string]>([
    ["a rate limit", () => jsonResponse({ error: {} }, 429), "auth.errors.tooManyRequests"],
    [
      "any other server failure",
      () => jsonResponse({ error: { code: "internal" } }, 500),
      "auth.errors.unknownError",
    ],
  ])("maps %s to its message", async (_case, respond, message) => {
    answerWith(respond);

    expect(await runAction({ email: EMAIL })).toEqual({ ok: false, message });
  });
});
