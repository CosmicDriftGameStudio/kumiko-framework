// The mechanics of the three /auth/mfa routes: body validation, dispatch, session minting, their own
// rate limiters and the error-status mapping. Challenge tokens and TOTP checks live in auth-mfa.

import { describe, expect, test } from "bun:test";
import { getSetCookies } from "@cosmicdrift/kumiko-testing/helpers";
import { InternalError, UnprocessableError } from "../../errors/index.ts";
import type { WriteResult } from "../../pipeline/dispatcher.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { PUBLIC_API_PATHS } from "../api-constants.ts";
import { type AuthRoutesConfig, createInMemoryLoginRateLimiter } from "../auth-routes.ts";
import { createJwtHelper } from "../jwt.ts";
import { AUTH_COOKIE_BASE, CSRF_COOKIE_BASE } from "../session-cookies.ts";
import {
  answersInTurn,
  authApp,
  bearer,
  memberOf,
  post,
  recordingDispatcher,
  TEST_JWT_SECRET,
} from "./auth-stage.ts";

// What the three routes name differently in AuthRoutesConfig but mean the same way.
type RouteSettings = {
  readonly handler: string | undefined;
  readonly rateLimit: AuthRoutesConfig["mfaVerifyRateLimit"];
  readonly errorStatusMap?: AuthRoutesConfig["mfaVerifyErrorStatusMap"];
};

type MfaRoute = {
  readonly path: string;
  readonly handler: string;
  readonly body: Record<string, string>;
  readonly malformed: Record<string, string>;
  readonly success: WriteResult;
  readonly configOf: (settings: RouteSettings) => Partial<AuthRoutesConfig>;
};

const SWITCH_TENANT_GATE = "auth-email-password:write:switch-tenant-mfa-gate";
const SETUP = {
  setupToken: "secret-carrying-setup-token",
  otpauthUri: "otpauth://totp/Kumiko:a%40b.c",
  recoveryCodes: ["AAAA-BBBB", "CCCC-DDDD"],
};
const REJECTED: WriteResult = {
  isSuccess: false,
  error: new UnprocessableError("invalid_totp_code"),
};
const sessionOf = (kind: string): WriteResult => ({
  isSuccess: true,
  data: { kind, session: TestUsers.user },
});

const VERIFY: MfaRoute = {
  path: "/api/auth/mfa/verify",
  handler: "auth-mfa:write:verify",
  body: { challengeToken: "opaque-challenge-token", code: "123456" },
  malformed: { challengeToken: "t" },
  success: sessionOf("mfa-verify-success"),
  configOf: ({ handler, rateLimit, errorStatusMap }) => ({
    mfaVerifyHandler: handler,
    mfaVerifyRateLimit: rateLimit,
    mfaVerifyErrorStatusMap: errorStatusMap,
    switchTenantMfaGateHandler: SWITCH_TENANT_GATE,
  }),
};

const PREAUTH_CONFIRM: MfaRoute = {
  path: "/api/auth/mfa/preauth-confirm",
  handler: "auth-mfa:write:enable-confirm-preauth",
  body: { setupToken: "secret-carrying-setup-token", code: "123456" },
  malformed: { setupToken: "t" },
  success: sessionOf("mfa-preauth-confirm-success"),
  configOf: ({ handler, rateLimit, errorStatusMap }) => ({
    mfaPreauthConfirmHandler: handler,
    mfaPreauthConfirmRateLimit: rateLimit,
    mfaPreauthConfirmErrorStatusMap: errorStatusMap,
  }),
};

const PREAUTH_ENABLE_START: MfaRoute = {
  path: "/api/auth/mfa/preauth-enable-start",
  handler: "auth-mfa:write:enable-start-preauth",
  body: { preauthSetupToken: "opaque-preauth-token", accountLabel: "a@b.c" },
  malformed: { preauthSetupToken: "t" },
  success: { isSuccess: true, data: SETUP },
  configOf: ({ handler, rateLimit, errorStatusMap }) => ({
    mfaPreauthEnableStartHandler: handler,
    mfaPreauthEnableStartRateLimit: rateLimit,
    mfaPreauthEnableStartErrorStatusMap: errorStatusMap,
  }),
};

const capOf = (attempts: number) => createInMemoryLoginRateLimiter(attempts, 60_000);

/** One attempt per call against an app whose handler always answers `result`. */
function mount(
  route: MfaRoute,
  {
    result = route.success,
    config = {},
    ...settings
  }: Partial<RouteSettings> & { result?: WriteResult; config?: Partial<AuthRoutesConfig> } = {},
) {
  const { dispatcher, writes } = recordingDispatcher(result);
  const wired = route.configOf({ handler: route.handler, rateLimit: null, ...settings });
  const app = authApp({ ...wired, ...config }, dispatcher);
  const attempt = (body = route.body, headers: Record<string, string> = {}) =>
    post(app, route.path, body, headers);
  return { attempt, writes };
}

describe.each([VERIFY, PREAUTH_CONFIRM, PREAUTH_ENABLE_START])("POST $path", (route) => {
  test("is public: answers without a JWT", async () => {
    expect(PUBLIC_API_PATHS.has(route.path)).toBe(true);
    expect((await mount(route).attempt()).status).toBe(200);
  });

  test("is not mounted when its handler is unset", async () => {
    expect((await mount(route, { handler: undefined }).attempt()).status).toBe(404);
  });

  test("400 on a malformed body, before dispatch and without spending the cap of 2", async () => {
    const { attempt, writes } = mount(route, { rateLimit: capOf(2) });
    const answers = await answersInTurn(Array(6).fill(() => attempt(route.malformed)));
    expect(answers).toEqual(Array(6).fill("400 invalid_body"));
    expect(writes).toEqual([]);
  });

  test("a handler failure maps through the route's own error-status map", async () => {
    const res = await mount(route, {
      result: REJECTED,
      errorStatusMap: { invalid_totp_code: 401 },
    }).attempt();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ isSuccess: false });
  });

  test("an unmapped handler failure falls back to the error's own httpStatus", async () => {
    const boom = new InternalError({ message: "boom" });
    const { attempt } = mount(route, { result: { isSuccess: false, error: boom } });
    expect((await attempt()).status).toBe(500);
  });

  test("failed attempts are answered 429 after the route's own cap", async () => {
    const { attempt } = mount(route, { result: REJECTED, rateLimit: capOf(2) });
    expect(await answersInTurn(Array(3).fill(() => attempt()))).toEqual([
      "422 invalid_totp_code",
      "422 invalid_totp_code",
      "429 rate_limited",
    ]);
  });
});

describe.each([VERIFY, PREAUTH_CONFIRM])("POST $path signs in", (route) => {
  test("dispatches the body to its handler and mints a JWT plus both cookies", async () => {
    const { attempt, writes } = mount(route);
    const res = await attempt();
    expect(res.status).toBe(200);
    expect(writes.map(({ type, payload }) => ({ type, payload }))).toEqual([
      { type: route.handler, payload: route.body },
    ]);
    const body: { isSuccess: boolean; token: string } = await res.json();
    expect(body.isSuccess).toBe(true);
    expect(body.token.length).toBeGreaterThan(20);
    expect(getSetCookies(res).get(AUTH_COOKIE_BASE)).toBeDefined();
    expect(getSetCookies(res).get(CSRF_COOKIE_BASE)).toBeDefined();
  });

  test("a success resets the rate-limit counter for that IP", async () => {
    const { attempt } = mount(route, { rateLimit: capOf(1) });
    expect((await attempt()).status).toBe(200);
    expect((await attempt()).status).toBe(200);
  });
});

describe("POST /api/auth/mfa/preauth-enable-start hands out a setup, not a session", () => {
  test("returns token, URI and recovery codes and mints no JWT", async () => {
    const { attempt, writes } = mount(PREAUTH_ENABLE_START);
    const res = await attempt();
    expect(res.status).toBe(200);
    expect(writes.map(({ type, payload }) => ({ type, payload }))).toEqual([
      { type: PREAUTH_ENABLE_START.handler, payload: PREAUTH_ENABLE_START.body },
    ]);
    expect(await res.json()).toEqual({ isSuccess: true, ...SETUP });
  });

  // The token is valid for its whole TTL and every replay costs 8 argon2id hashes, so successes count.
  test("successful replays are capped too", async () => {
    const { attempt } = mount(PREAUTH_ENABLE_START, { rateLimit: capOf(2) });
    const answers = await answersInTurn(Array(3).fill(() => attempt()));
    expect(answers).toEqual(["200", "200", "429 rate_limited"]);
  });

  // hops=1 makes the forwarded addresses distinct clients; hops=0 would hide the token axis.
  test("the cap follows the preauthSetupToken across rotating x-forwarded-for", async () => {
    const config = { trustedProxyHops: 1 };
    const { attempt } = mount(PREAUTH_ENABLE_START, { rateLimit: capOf(2), config });
    const from = (preauthSetupToken: string, address: string) => () =>
      attempt({ preauthSetupToken, accountLabel: "a@b.c" }, { "x-forwarded-for": address });
    const answers = await answersInTurn([
      from("shared-token", "10.0.0.1"),
      from("shared-token", "10.0.0.2"),
      from("shared-token", "10.0.0.3"),
      from("other-token", "10.0.0.4"),
    ]);
    expect(answers).toEqual(["200", "200", "429 rate_limited", "200"]);
  });

  test("rate limit null disables limiting", async () => {
    const { attempt } = mount(PREAUTH_ENABLE_START);
    const answers = await answersInTurn(Array(15).fill(() => attempt()));
    expect(answers).toEqual(Array(15).fill("200"));
  });
});

describe("mfaVerifyHandler wiring", () => {
  test("postAuthLanding puts landingPath on the verify response", async () => {
    const config: Partial<AuthRoutesConfig> = {
      postAuthLanding: ({ flow }) => (flow === "login" ? "/a/profile" : undefined),
    };
    const res = await mount(VERIFY, { config }).attempt();
    expect(await res.json()).toMatchObject({ landingPath: "/a/profile" });
  });

  test("is refused without a switch-tenant gate handler", () => {
    const config = { switchTenantMfaGateHandler: undefined };
    expect(() => mount(VERIFY, { config })).toThrow(/switchTenantMfaGateHandler/);
  });

  test("switch-tenant mints the roles the gate cleared, not a second lookup", async () => {
    const tenantId = testTenantId(2);
    const { dispatcher, writes } = recordingDispatcher(
      { isSuccess: true, data: { kind: "mfa-gate-clear", roles: ["Member", "GateRole"] } },
      memberOf(tenantId, ["Member"]),
    );
    const app = authApp(VERIFY.configOf({ handler: VERIFY.handler, rateLimit: null }), dispatcher);
    const token = await createJwtHelper(TEST_JWT_SECRET).sign(TestUsers.user);
    const res = await post(app, "/api/auth/switch-tenant", { tenantId }, bearer(token));
    expect(res.status).toBe(200);
    expect(writes.map(({ type }) => type)).toEqual([SWITCH_TENANT_GATE]);
    expect(await res.json()).toMatchObject({ roles: ["Member", "GateRole"] });
  });
});

describe("AuthRoutesConfig.trustedProxyHops", () => {
  test.each([
    ["negative", -1],
    ["not an integer", 1.5],
  ])("a hop count that is %s fails at construction", (_label, trustedProxyHops) => {
    const build = () => mount(VERIFY, { config: { trustedProxyHops } });
    expect(build).toThrow(/non-negative integer/);
  });

  // Every request fails, so with a cap of 2 a 429 on the third means they shared one bucket.
  test.each<[string, number | undefined, Record<string, string>[], number[]]>([
    [
      "hops=1: rotating the untrusted prefix stays in the real client's bucket",
      1,
      [1, 2, 3].map((n) => ({ "x-forwarded-for": `1.2.3.${n}, 9.9.9.9` })),
      [422, 422, 429],
    ],
    [
      "hops=1: a different last entry is a different client",
      1,
      ["9.9.9.9", "9.9.9.9", "9.9.9.9", "8.8.8.8"].map((client) => ({
        "x-forwarded-for": `fake, ${client}`,
      })),
      [422, 422, 429, 422],
    ],
    [
      "hops=0 (default): x-forwarded-for is ignored, all share one bucket",
      undefined,
      ["1.1.1.1", "1.1.1.1", "1.1.1.1", "2.2.2.2"].map((first) => ({
        "x-forwarded-for": `${first}, 9.9.9.9`,
      })),
      [422, 422, 429, 429],
    ],
    [
      "hops=2 with a shorter chain: distinct clients collapse into unknown",
      2,
      ["9.9.9.9", "7.7.7.7", "6.6.6.6"].map((only) => ({ "x-forwarded-for": only })),
      [422, 422, 429],
    ],
    ["hops=1 without proxy headers: all collapse into unknown", 1, [{}, {}, {}], [422, 422, 429]],
    [
      "hops=1: a rotating X-Real-IP is ignored",
      1,
      [10, 11, 12].map((n) => ({ "x-real-ip": `203.0.113.${n}` })),
      [422, 422, 429],
    ],
  ])("%s", async (_label, trustedProxyHops, requests, statuses) => {
    const config = { trustedProxyHops };
    const { attempt } = mount(VERIFY, { result: REJECTED, rateLimit: capOf(2), config });
    const answers = await answersInTurn(
      requests.map((headers) => () => attempt(VERIFY.body, headers)),
    );
    expect(answers.map((answer) => Number.parseInt(answer, 10))).toEqual(statuses);
  });
});
