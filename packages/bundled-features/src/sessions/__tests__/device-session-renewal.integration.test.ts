import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { fetchOne, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, EXT_TENANT_LIFECYCLE_STATUS } from "@cosmicdrift/kumiko-framework/engine";
import { getSetCookieValue } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as jose from "jose";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { deleteMembershipViaEventStore } from "../../tenant/testing.ts";
import { userSessionTable } from "../schema/user-session.ts";
import { SESSIONS_TEST_TENANT, setupSessionsTestStack } from "./sessions-test-stack.ts";
import type { makeSessionHelpers } from "./test-helpers.ts";

// A native client signs in once, trades its fresh JWT for a device secret and
// from then on gets new JWTs for the SAME session without the password, until
// the session's absolute end or any revocation.

const DEVICE_PATH = "/api/auth/session/device";
const RENEW_PATH = "/api/auth/session/renew";
const PASSWORD = "first-password";

let tenantStatus = "active";
// Mounted like tenant-lifecycle's own provider, so the test covers how the route gets its resolver.
const lifecycleStatusFeature = defineFeature("test-lifecycle-status", (r) => {
  r.extendsRegistrar(EXT_TENANT_LIFECYCLE_STATUS, {});
  r.applyExtension({
    name: EXT_TENANT_LIFECYCLE_STATUS,
    entity: "test-lifecycle-status",
    resolveStatus: async () => ({ status: tenantStatus }),
  });
});

let renewLimiter = createInMemoryLoginRateLimiter(1_000);
function reserveSlot(key: string) {
  if (!renewLimiter.reserve) throw new Error("limiter without reserve");
  return renewLimiter.reserve(key);
}

let stack: TestStack;
let h: ReturnType<typeof makeSessionHelpers>;
let resetBetweenTests: () => Promise<void>;

beforeAll(async () => {
  const setup = await setupSessionsTestStack({
    features: [lifecycleStatusFeature],
    auth: {
      sessionRenewRateLimit: {
        check: (key) => renewLimiter.check(key),
        reset: (key) => renewLimiter.reset(key),
        reserve: (key) => reserveSlot(key),
        refund: async (key, window) => renewLimiter.refund?.(key, window),
      },
    },
  });
  stack = setup.stack;
  h = setup.h;
  resetBetweenTests = setup.resetBetweenTests;
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  tenantStatus = "active";
  renewLimiter = createInMemoryLoginRateLimiter(1_000);
  await resetBetweenTests();
});

type IssueBody = { isSuccess: boolean; deviceSecret?: string; expiresAt?: string; error?: string };
type RenewBody = {
  isSuccess: boolean;
  token?: string;
  deviceSecret?: string;
  user?: { id: string; tenantId: string; roles: string[] };
  error?: string;
};

async function signInWithDevice(email: string, opts?: { roles?: readonly string[] }) {
  const { userId } = await h.seedUser(email, PASSWORD, opts);
  const login = await h.login(email, PASSWORD);
  const res = await h.authedPost(DEVICE_PATH, login.token);
  expect(res.status).toBe(200);
  const body = (await res.json()) as IssueBody;
  if (body.deviceSecret === undefined) throw new Error("device secret missing");
  return { userId, ...login, deviceSecret: body.deviceSecret, issued: body };
}

async function renew(sessionId: string, deviceSecret: string) {
  const res = await stack.http.raw("POST", RENEW_PATH, { sessionId, deviceSecret });
  return { status: res.status, body: (await res.json()) as RenewBody };
}

async function expectRejected(sessionId: string, deviceSecret: string): Promise<void> {
  const { status, body } = await renew(sessionId, deviceSecret);
  expect(status).toBe(401);
  expect(body).toEqual({ isSuccess: false, error: "device_session_invalid" });
}

async function renewOk(sessionId: string, deviceSecret: string) {
  const { status, body } = await renew(sessionId, deviceSecret);
  expect(status).toBe(200);
  if (body.token === undefined || body.deviceSecret === undefined) {
    throw new Error("renew answered without token or secret");
  }
  return { token: body.token, deviceSecret: body.deviceSecret, user: body.user };
}

describe("issue device secret", () => {
  test("returns a secret, stores only its SHA-256 and reports the session end", async () => {
    const { sid, deviceSecret, issued } = await signInWithDevice("issue@example.com");

    expect(deviceSecret).toMatch(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    const row = await fetchOne<{
      deviceSecretHash: string | null;
      expiresAt: { epochMilliseconds: number };
    }>(stack.db, userSessionTable, { id: sid });
    expect(row?.deviceSecretHash).toBe(createHash("sha256").update(deviceSecret).digest("hex"));
    expect(issued.expiresAt).toBe(
      Temporal.Instant.fromEpochMilliseconds(row?.expiresAt.epochMilliseconds ?? 0).toString(),
    );
  });

  test("a second issue for the same session is rejected", async () => {
    const { token } = await signInWithDevice("twice@example.com");
    const res = await h.authedPost(DEVICE_PATH, token);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ isSuccess: false, error: "device_secret_exists" });
  });

  test("cookie transport is rejected", async () => {
    await h.seedUser("cookie@example.com", PASSWORD);
    const login = await stack.http.raw("POST", "/api/auth/login", {
      email: "cookie@example.com",
      password: PASSWORD,
    });
    const authCookie = getSetCookieValue(login, "kumiko_auth");
    const csrfCookie = getSetCookieValue(login, "kumiko_csrf");
    expect(authCookie).toBeDefined();
    expect(csrfCookie).toBeDefined();

    const res = await stack.http.raw("POST", DEVICE_PATH, undefined, {
      Cookie: `kumiko_auth=${authCookie}; kumiko_csrf=${csrfCookie}`,
      "X-CSRF-Token": csrfCookie ?? "",
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ isSuccess: false, error: "bearer_transport_required" });
  });

  test("a sign-in older than five minutes is rejected", async () => {
    const { userId } = await h.seedUser("stale@example.com", PASSWORD);
    const { sid } = await h.login("stale@example.com", PASSWORD);
    const staleToken = await stack.jwt.sign({
      id: userId,
      tenantId: SESSIONS_TEST_TENANT,
      roles: ["User"],
      sid,
      signedInAt: Math.floor(Date.now() / 1000) - 10 * 60,
      signInMethod: "password",
    });

    const res = await h.authedPost(DEVICE_PATH, staleToken);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ isSuccess: false, error: "fresh_sign_in_required" });
    const row = await fetchOne<{ deviceSecretHash: string | null }>(stack.db, userSessionTable, {
      id: sid,
    });
    expect(row?.deviceSecretHash).toBeNull();
  });
});

describe("renew session", () => {
  test("returns a new JWT for the same session that the API accepts", async () => {
    const { userId, sid, deviceSecret } = await signInWithDevice("renew@example.com");

    const renewed = await renewOk(sid, deviceSecret);
    expect(renewed.deviceSecret).not.toBe(deviceSecret);
    expect(renewed.user).toEqual({ id: userId, tenantId: SESSIONS_TEST_TENANT, roles: ["User"] });
    expect(jose.decodeJwt(renewed.token).jti).toBe(sid);

    const session = await stack.http.raw("GET", "/api/auth/session", undefined, {
      Authorization: `Bearer ${renewed.token}`,
    });
    expect(session.status).toBe(200);
  });

  test("renews again with the rotated secret; the first secret is then dead", async () => {
    const { sid, deviceSecret: first } = await signInWithDevice("rotate@example.com");
    const second = await renewOk(sid, first);
    await renewOk(sid, second.deviceSecret);
    await expectRejected(sid, first);
  });

  test("a replayed retired secret ends the session for both holders", async () => {
    const { sid, deviceSecret: first } = await signInWithDevice("replay@example.com");
    const second = await renewOk(sid, first);
    const third = await renewOk(sid, second.deviceSecret);

    await expectRejected(sid, first);
    await expectRejected(sid, third.deviceSecret);
    const res = await stack.http.raw("GET", "/api/auth/session", undefined, {
      Authorization: `Bearer ${third.token}`,
    });
    expect(res.status).toBe(401);
  });

  test("a guessed secret does not end the session", async () => {
    const { sid, deviceSecret } = await signInWithDevice("guess@example.com");
    await expectRejected(sid, `${"A".repeat(43)}.${"B".repeat(43)}`);
    await renewOk(sid, deviceSecret);
  });

  test("a lost renew response: the previous secret works until the new one is used", async () => {
    const { sid, deviceSecret: first } = await signInWithDevice("lost@example.com");
    const lost = await renewOk(sid, first);

    const retried = await renewOk(sid, first);
    await renewOk(sid, retried.deviceSecret);
    await expectRejected(sid, lost.deviceSecret);
  });

  test("keeps the original sign-in time and method", async () => {
    const { sid, token, deviceSecret } = await signInWithDevice("auth-time@example.com");
    const original = jose.decodeJwt(token);
    expect(typeof original["auth_time"]).toBe("number");

    const renewed = jose.decodeJwt((await renewOk(sid, deviceSecret)).token);
    expect(renewed["auth_time"]).toBe(original["auth_time"]);
    expect(renewed["sign_in_method"]).toBe(original["sign_in_method"]);
  });

  test("re-derives the roles from the database", async () => {
    const { userId, sid, deviceSecret } = await signInWithDevice("roles@example.com");
    await h.setMembershipRolesWithoutRevoke(userId, ["Admin"]);

    const renewed = await renewOk(sid, deviceSecret);
    expect(renewed.user?.roles).toEqual(["Admin"]);
    expect(jose.decodeJwt(renewed.token)["roles"]).toEqual(["Admin"]);
  });

  test("two concurrent renewals leave exactly one valid chain", async () => {
    const { sid, deviceSecret } = await signInWithDevice("race@example.com");

    const results = await Promise.all([renew(sid, deviceSecret), renew(sid, deviceSecret)]);
    // A renewal that reads after the other one committed still counts as a retry with the previous secret.
    const answered = results.flatMap((r) => r.body.deviceSecret ?? []);
    expect(answered.length).toBeGreaterThanOrEqual(1);
    const row = await fetchOne<{ deviceSecretHash: string | null }>(stack.db, userSessionTable, {
      id: sid,
    });
    const valid = answered.filter(
      (secret) => createHash("sha256").update(secret).digest("hex") === row?.deviceSecretHash,
    );
    expect(valid).toHaveLength(1);
    await renewOk(sid, valid[0] ?? "");
    await expectRejected(sid, deviceSecret);
  });

  test("an unknown secret or malformed body gets the same 401", async () => {
    const { sid } = await signInWithDevice("unknown@example.com");
    await expectRejected(sid, "not-the-secret");
    await expectRejected("not-a-session-id", "not-the-secret");
    const res = await stack.http.raw("POST", RENEW_PATH, { sessionId: sid });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ isSuccess: false, error: "device_session_invalid" });
  });
});

describe("renewal rate limit", () => {
  test("refused renewals use it up, successful ones do not", async () => {
    const { sid, deviceSecret } = await signInWithDevice("limited@example.com");
    renewLimiter = createInMemoryLoginRateLimiter(2);
    let secret = deviceSecret;
    for (let round = 0; round < 4; round += 1) {
      secret = (await renewOk(sid, secret)).deviceSecret;
    }
    await expectRejected(sid, "guess-1");
    await expectRejected(sid, "guess-2");

    const limited = await renew(sid, secret);

    expect(limited.status).toBe(429);
    expect(limited.body.token).toBeUndefined();
  });
});

describe("renewal ends with the session", () => {
  test("tenant being destroyed", async () => {
    const { sid, deviceSecret } = await signInWithDevice("teardown@example.com");
    tenantStatus = "destroying";
    await expectRejected(sid, deviceSecret);
  });

  test("logout", async () => {
    const { sid, token, deviceSecret } = await signInWithDevice("logout@example.com");
    expect((await h.authedPost("/api/auth/logout", token)).status).toBe(200);
    await expectRejected(sid, deviceSecret);
  });

  test("session expired", async () => {
    const { sid, deviceSecret } = await signInWithDevice("expired@example.com");
    await updateMany(
      stack.db,
      userSessionTable,
      { expiresAt: Temporal.Now.instant().subtract({ seconds: 1 }) },
      { id: sid },
    );
    await expectRejected(sid, deviceSecret);
  });

  test("password changed on another device", async () => {
    const { sid, deviceSecret } = await signInWithDevice("password@example.com");
    const desk = await h.login("password@example.com", PASSWORD);

    const change = await h.authedPost("/api/write", desk.token, {
      type: AuthHandlers.changePassword,
      payload: { oldPassword: PASSWORD, newPassword: "second-password-long" },
    });
    expect(change.status).toBe(200);

    await expectRejected(sid, deviceSecret);
  });

  test("membership removed", async () => {
    const { userId, sid, deviceSecret } = await signInWithDevice("member@example.com");
    // Event-store delete leaves the session row live, so only the membership check can reject.
    await deleteMembershipViaEventStore(stack.db, { userId, tenantId: SESSIONS_TEST_TENANT });
    await expectRejected(sid, deviceSecret);
  });
});
