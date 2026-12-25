import { describe, expect, spyOn, test } from "bun:test";
import {
  consoleCallsFromNamespace,
  consoleCallsMentioning,
  getSetCookies,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Hono } from "hono";
import type { SessionUser } from "../../engine/types/index.ts";
import { InternalError, type KumikoError, RateLimitError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { PUBLIC_API_PATHS } from "../api-constants.ts";
import { type AuthRoutesConfig, createInMemoryLoginRateLimiter } from "../auth-routes.ts";
import { createAuthRouteContext, type MintSessionOptions } from "../auth-routes-context.ts";
import {
  createPreviewLoginRoutes,
  isValidPreviewLoginLink,
  PREVIEW_LOGIN_PATH,
  previewLoginSignature,
} from "../auth-routes-preview-login.ts";
import { LoginLinkRequestBody } from "../auth-routes-shared.ts";
import { createJwtHelper } from "../jwt.ts";
import { AUTH_COOKIE_BASE, CSRF_COOKIE_BASE } from "../session-cookies.ts";
import {
  answersInTurn,
  authApp,
  bearer,
  post,
  recordingDispatcher,
  stubDispatcher,
  TEST_JWT_SECRET,
} from "./auth-stage.ts";

const jwt = createJwtHelper(TEST_JWT_SECRET);
const { tenantId } = TestUsers.otherTenant;
const session = { kind: "auth-session", session: TestUsers.user };
const invite = {
  acceptHandler: "auth:write:invite-accept",
  acceptWithLoginHandler: "auth:write:invite-accept-with-login",
  signupCompleteHandler: "auth:write:invite-signup-complete",
};

describe("invalid_body before dispatch", () => {
  test.each([
    ["login without password", "/api/auth/login", { email: "a@b.c" }],
    ["invite-accept with an empty body", "/api/auth/invite-accept", {}],
    [
      "invite-accept-with-login without email",
      "/api/auth/invite-accept-with-login",
      { token: "t", password: "long-enough-pw" },
    ],
  ])("%s", async (_label, path, payload) => {
    const { writes, dispatcher } = recordingDispatcher({ isSuccess: true, data: session });
    const token = await jwt.sign(TestUsers.user);
    const res = await post(authApp({ invite }, dispatcher), path, payload, bearer(token));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ isSuccess: false, error: "invalid_body" });
    expect(writes).toEqual([]);
  });
});

describe("invite routes", () => {
  test("invite-accept requires a JWT", async () => {
    expect(PUBLIC_API_PATHS.has("/api/auth/invite-accept")).toBe(false);
    const { writes, dispatcher } = recordingDispatcher({ isSuccess: true, data: session });
    const app = authApp({ invite }, dispatcher);
    expect((await post(app, "/api/auth/invite-accept", { token: "t" })).status).toBe(401);
    expect(writes).toEqual([]);
  });

  test("invite-accept writes as the caller and returns tenantId, role, alreadyMember", async () => {
    const accepted = { tenantId, role: "Editor", alreadyMember: true };
    const data = { kind: "invite-accepted", ...accepted };
    const { writes, dispatcher } = recordingDispatcher({ isSuccess: true, data });
    const headers = bearer(await jwt.sign(TestUsers.user));
    const payload = { token: "invite-token-abc" };
    const app = authApp({ invite }, dispatcher);
    const res = await post(app, "/api/auth/invite-accept", payload, headers);
    expect(res.status).toBe(200);
    expect(writes).toEqual([{ type: invite.acceptHandler, payload, userId: TestUsers.user.id }]);
    expect(await res.json()).toEqual({ isSuccess: true, ...accepted });
  });

  test("invite-accept-with-login mints a JWT plus cookies", async () => {
    const data = { ...session, tenantId, role: "User" };
    const { writes, dispatcher } = recordingDispatcher({ isSuccess: true, data });
    const payload = { token: "invite-t", email: "user@example.com", password: "password123" };
    const app = authApp({ invite }, dispatcher);
    const res = await post(app, "/api/auth/invite-accept-with-login", payload);
    expect(res.status).toBe(200);
    expect(writes).toMatchObject([{ type: invite.acceptWithLoginHandler }]);
    expect(writes[0]?.payload).toEqual(payload);
    expect(await res.json()).toMatchObject({
      isSuccess: true,
      tenantId,
      role: "User",
      token: expect.any(String),
    });
    expect(getSetCookies(res).get(AUTH_COOKIE_BASE)).toBeDefined();
    expect(getSetCookies(res).get(CSRF_COOKIE_BASE)).toBeDefined();
  });
});

describe("signup link info", () => {
  const signup = {
    requestHandler: "auth-email-password:write:signup-request",
    confirmHandler: "auth-email-password:write:signup-confirm",
  };
  const infoHandler = "auth-email-password:query:signup-link-info";

  function infoRoute(config: Partial<AuthRoutesConfig>) {
    const asked: unknown[] = [];
    const query = async (_type: unknown, payload: unknown) => {
      asked.push(payload);
      return {};
    };
    const app = authApp(config, stubDispatcher({ query }));
    return { asked, info: (body: unknown) => post(app, "/api/auth/signup-link-info", body) };
  }

  test("is 429 after the IP's cap, before dispatching", async () => {
    const loginRateLimit = createInMemoryLoginRateLimiter(2, 60_000);
    const { asked, info } = infoRoute({ signup: { ...signup, infoHandler }, loginRateLimit });
    const answers = await answersInTurn(Array(3).fill(() => info({ token: "t" })));
    expect(answers).toEqual(["200", "200", "429 rate_limited"]);
    expect(asked).toHaveLength(2);
  });

  test("is 400 without a token, and 404 without an infoHandler", async () => {
    const mounted = infoRoute({ signup: { ...signup, infoHandler } });
    expect((await mounted.info({})).status).toBe(400);
    expect((await infoRoute({ signup }).info({ token: "t" })).status).toBe(404);
  });

  test("is reachable without a session", () => {
    expect(PUBLIC_API_PATHS).toContain("/api/auth/signup-link-info");
  });
});

describe("login link", () => {
  const requestHandler = "auth-email-password:write:request-login-link";
  const infoHandler = "auth-email-password:query:login-link-info";

  function infoRoute(config: Partial<AuthRoutesConfig>) {
    const asked: unknown[] = [];
    const query = async (_type: unknown, payload: unknown) => {
      asked.push(payload);
      return { state: "expired" };
    };
    const app = authApp(config, stubDispatcher({ query }));
    return { asked, info: (body: unknown) => post(app, "/api/auth/login-link-info", body) };
  }

  test("login-link-info is 429 after the IP's cap, before dispatching", async () => {
    const loginRateLimit = createInMemoryLoginRateLimiter(2, 60_000);
    const { asked, info } = infoRoute({
      loginLink: { requestHandler, infoHandler },
      loginRateLimit,
    });
    const answers = await answersInTurn(Array(3).fill(() => info({ token: "t" })));
    expect(answers).toEqual(["200", "200", "429 rate_limited"]);
    expect(asked).toHaveLength(2);
  });

  test("login-link-info is 400 without a token, and 404 without an infoHandler", async () => {
    const mounted = infoRoute({ loginLink: { requestHandler, infoHandler } });
    expect((await mounted.info({})).status).toBe(400);
    const bare = infoRoute({ loginLink: { requestHandler } });
    expect((await bare.info({ token: "t" })).status).toBe(404);
  });

  test.each([
    ["valid is kept", { email: "a@example.com", source: "weekly-46" }, "weekly-46"],
    ["with a space is dropped", { email: "a@example.com", source: "no good!" }, undefined],
    ["over 64 characters is dropped", { token: "t", source: "x".repeat(65) }, undefined],
  ])("a source that is %s, the body stays valid", (_label, body, source) => {
    expect(LoginLinkRequestBody.parse(body)).toEqual({ ...body, source });
  });
});

describe("POST /auth/request-password-reset failure logging", () => {
  async function requestReset(error: KumikoError) {
    using errors = spyOn(console, "error").mockImplementation(() => {});
    const { dispatcher } = recordingDispatcher({ isSuccess: false, error });
    const app = authApp(
      {
        passwordReset: {
          requestHandler: "auth:write:request-password-reset",
          confirmHandler: "auth:write:reset-password",
        },
      },
      dispatcher,
    );
    const body = { email: "someone@example.com" };
    const res = await post(app, "/api/auth/request-password-reset", body);
    return {
      status: res.status,
      logged: consoleCallsFromNamespace(errors, "kumiko"),
      failures: consoleCallsMentioning(errors, "token request handler"),
    };
  }

  // An attacker can trigger rate_limited at will and must not fill the log with it.
  test("rate_limited stays silent and answers the uniform success", async () => {
    const window = { limit: 1, windowSeconds: 60, remaining: 0, retryAfterSeconds: 60 };
    const limit = { bucket: "reset", resetAt: "2026-01-01T00:00:00Z", ...window };
    const { status, logged } = await requestReset(new RateLimitError(limit));
    expect(status).toBe(200);
    expect(logged).toEqual([]);
  });

  test("an unexpected failure code is logged once, behind the same 200", async () => {
    const { status, failures } = await requestReset(new InternalError({ message: "boom" }));
    expect(status).toBe(200);
    expect(failures.map((call) => call[1])).toMatchObject([{ code: "internal_error" }]);
  });
});

describe("mintSessionAndRespond sign-in proof", () => {
  const SIGNED_IN_AT = 1700000000;
  const supplied: SessionUser = {
    ...TestUsers.user,
    signedInAt: SIGNED_IN_AT,
    signInMethod: "password",
  };

  async function mint(user: SessionUser, options?: MintSessionOptions) {
    const context = createAuthRouteContext(stubDispatcher(), jwt, {
      membershipQuery: "tenant:query:memberships",
    });
    const app = new Hono().get("/mint", async (c) =>
      c.json({ token: await context.mintSessionAndRespond(c, user, options) }),
    );
    const { token }: { token: string } = await (await app.request("/mint")).json();
    return jwt.verify(token);
  }

  test("without options a signedInAt on the session never reaches the token", async () => {
    const claims = await mint(supplied);
    expect(claims.auth_time).toBeUndefined();
    expect(claims.sign_in_method).toBeUndefined();
  });

  test("signedInNow stamps the current time instead of the supplied one", async () => {
    const claims = await mint(supplied, { signedInNow: true, signInMethod: "passkey" });
    expect(claims.auth_time).toBeGreaterThan(SIGNED_IN_AT);
    expect(claims.sign_in_method).toBe("passkey");
  });

  test("carrySignInFrom keeps the proven time of the named session", async () => {
    const later = { ...TestUsers.user, signedInAt: SIGNED_IN_AT + 999 };
    const claims = await mint(later, { carrySignInFrom: supplied });
    expect(claims).toMatchObject({ auth_time: SIGNED_IN_AT, sign_in_method: "password" });
  });
});

describe("preview login", () => {
  // Shared with kumiko-studio's preview-login signer: same key, exp and expected signature.
  const LOGIN_KEY = "test-login-key";
  const EXP = "1700000060";
  const SIG = "fc83bf82342047b1f78d041ebada71e9a016a402fc97c41ccb5686b3f4a17fa7";
  const NOW = 1700000000;
  const FAR_EXP = String(NOW + 3600);
  const LINK = { loginKey: LOGIN_KEY, exp: EXP, sig: SIG, nowSeconds: NOW };

  test("the signature matches the fixed test vector and its link is valid", () => {
    expect(previewLoginSignature(LOGIN_KEY, EXP)).toBe(SIG);
    expect(isValidPreviewLoginLink(LINK)).toBe(true);
  });

  test.each<[string, Partial<Parameters<typeof isValidPreviewLoginLink>[0]>]>([
    ["signed with another key", { sig: previewLoginSignature("other-key", EXP) }],
    ["signed for another exp", { exp: "1700000061" }],
    ["expiring this second", { nowSeconds: Number(EXP) }],
    ["expired", { nowSeconds: Number(EXP) + 1 }],
    [
      "correctly signed but too far ahead",
      { exp: FAR_EXP, sig: previewLoginSignature(LOGIN_KEY, FAR_EXP) },
    ],
    ["exp 17e8", { exp: "17e8", sig: previewLoginSignature(LOGIN_KEY, "17e8") }],
    ["exp -1", { exp: "-1", sig: previewLoginSignature(LOGIN_KEY, "-1") }],
    ["exp missing", { exp: undefined }],
    ["sig shortened", { sig: SIG.slice(2) }],
    ["sig not hex", { sig: `${SIG.slice(0, 62)}zz` }],
    ["sig missing", { sig: undefined }],
    ["an empty login key", { loginKey: "", sig: previewLoginSignature("", EXP) }],
  ])("a link is refused: %s", (_label, override) => {
    expect(isValidPreviewLoginLink({ ...LINK, ...override })).toBe(false);
  });

  test("the minted session carries no signedInAt, even if the owner session has one", async () => {
    const app = createPreviewLoginRoutes(stubDispatcher(), jwt, {
      membershipQuery: "tenant:query:memberships",
      previewLogin: {
        loginKey: LOGIN_KEY,
        resolveOwnerSession: async () => ({ ...TestUsers.user, signedInAt: NOW }),
      },
    });
    const exp = String(Math.floor(Date.now() / 1000) + 30);
    const sig = previewLoginSignature(LOGIN_KEY, exp);
    const res = await app?.request(`${PREVIEW_LOGIN_PATH}?exp=${exp}&sig=${sig}`);
    expect(res?.status).toBe(302);
    const token = res && getSetCookies(res).get(AUTH_COOKIE_BASE)?.value;
    expect((await jwt.verify(token ?? "")).auth_time).toBeUndefined();
  });
});
