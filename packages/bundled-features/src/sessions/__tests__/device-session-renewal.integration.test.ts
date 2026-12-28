import { beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, EXT_TENANT_LIFECYCLE_STATUS } from "@cosmicdrift/kumiko-framework/engine";
import { getSetCookieValue } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as jose from "jose";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { deleteMembershipViaEventStore } from "../../tenant/testing.ts";
import { userSessionTable } from "../schema/user-session.ts";
import { createSessionCallbacks } from "../session-callbacks.ts";
import { type Member, PASSWORD, sessionsSuite, TENANT } from "./test-helpers.ts";

// A native client signs in once, trades its fresh JWT for a device secret and from then on gets new
// JWTs for the SAME session without the password, until the session's absolute end or a revocation.

const DEVICE_PATH = "/api/auth/session/device";
const RENEW_PATH = "/api/auth/session/renew";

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

const { stack, h, signUp, signInAgain, sessionRow, getSession, ...app } = sessionsSuite({
  features: [lifecycleStatusFeature],
  auth: {
    sessionRenewRateLimit: {
      check: (key) => renewLimiter.check(key),
      reset: (key) => renewLimiter.reset(key),
      reserve: reserveSlot,
      refund: async (key, window) => renewLimiter.refund?.(key, window),
    },
  },
});

beforeEach(() => {
  tenantStatus = "active";
  renewLimiter = createInMemoryLoginRateLimiter(1_000);
});

type Device = Member & { readonly deviceSecret: string; readonly expiresAt: string };
type Renewal = {
  isSuccess: boolean;
  token?: string;
  deviceSecret?: string;
  user?: { id: string; tenantId: string; roles: string[] };
  error?: string;
};

const sha256 = (secret: string) => createHash("sha256").update(secret).digest("hex");

async function answerOf(pending: Response | Promise<Response>) {
  const response = await pending;
  return { status: response.status, body: await response.json() };
}
const refusal = (status: number, error: string) => ({ status, body: { isSuccess: false, error } });
const INVALID = refusal(401, "device_session_invalid");

async function signInWithDevice(): Promise<Device> {
  const member = await signUp();
  const { status, body } = await answerOf(h.authedPost(DEVICE_PATH, member.token));
  expect(status).toBe(200);
  if (typeof body.deviceSecret !== "string") throw new Error("device secret missing");
  return { ...member, deviceSecret: body.deviceSecret, expiresAt: body.expiresAt };
}

const renew = (
  sessionId: string,
  deviceSecret?: string,
): Promise<{ status: number; body: Renewal }> =>
  answerOf(stack.http.raw("POST", RENEW_PATH, { sessionId, deviceSecret }));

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
    const { sid, deviceSecret, expiresAt } = await signInWithDevice();
    expect(deviceSecret).toMatch(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    const row = await sessionRow(sid);
    expect(row.deviceSecretHash).toBe(sha256(deviceSecret));
    expect(expiresAt).toBe(row.expiresAt.toString());
  });

  test("a second issue for the same session is rejected", async () => {
    const { token } = await signInWithDevice();
    expect(await answerOf(h.authedPost(DEVICE_PATH, token))).toEqual(
      refusal(409, "device_secret_exists"),
    );
  });

  test("cookie transport is rejected", async () => {
    const { email } = await signUp();
    const credentials = { email, password: PASSWORD };
    const login = await stack.http.raw("POST", "/api/auth/login", credentials);
    const authCookie = getSetCookieValue(login, "kumiko_auth");
    const csrfCookie = getSetCookieValue(login, "kumiko_csrf");
    expect(authCookie).toBeDefined();
    expect(csrfCookie).toBeDefined();

    const issued = stack.http.raw("POST", DEVICE_PATH, undefined, {
      Cookie: `kumiko_auth=${authCookie}; kumiko_csrf=${csrfCookie}`,
      "X-CSRF-Token": csrfCookie ?? "",
    });
    expect(await answerOf(issued)).toEqual(refusal(403, "bearer_transport_required"));
  });

  test("a sign-in older than five minutes is rejected", async () => {
    const { userId, sid } = await signUp();
    const staleToken = await stack.jwt.sign({
      id: userId,
      tenantId: TENANT,
      roles: ["User"],
      sid,
      signedInAt: Math.floor(Date.now() / 1000) - 10 * 60,
      signInMethod: "password",
    });
    expect(await answerOf(h.authedPost(DEVICE_PATH, staleToken))).toEqual(
      refusal(422, "fresh_sign_in_required"),
    );
    expect((await sessionRow(sid)).deviceSecretHash).toBeNull();
  });
});

describe("renew session", () => {
  test("returns a new JWT for the same session that the API accepts", async () => {
    const { userId, sid, token, deviceSecret } = await signInWithDevice();
    const original = jose.decodeJwt(token);
    expect(typeof original["auth_time"]).toBe("number");

    const renewed = await renewOk(sid, deviceSecret);

    expect(renewed.deviceSecret).not.toBe(deviceSecret);
    expect(renewed.user).toEqual({ id: userId, tenantId: TENANT, roles: ["User"] });
    const claims = jose.decodeJwt(renewed.token);
    expect(claims.jti).toBe(sid);
    expect(claims["auth_time"]).toBe(original["auth_time"]);
    expect(claims["sign_in_method"]).toBe(original["sign_in_method"]);
    expect((await getSession(renewed.token)).status).toBe(200);
  });

  test("a replayed retired secret is refused and ends the session for both holders", async () => {
    const { sid, deviceSecret: first } = await signInWithDevice();
    const second = await renewOk(sid, first);
    const third = await renewOk(sid, second.deviceSecret);

    expect(await renew(sid, first)).toEqual(INVALID);
    expect(await renew(sid, third.deviceSecret)).toEqual(INVALID);
    expect((await getSession(third.token)).status).toBe(401);
  });

  test("a guessed secret does not end the session", async () => {
    const { sid, deviceSecret } = await signInWithDevice();
    expect(await renew(sid, `${"A".repeat(43)}.${"B".repeat(43)}`)).toEqual(INVALID);
    await renewOk(sid, deviceSecret);
  });

  test("a lost renew response: the previous secret works until the new one is used", async () => {
    const { sid, deviceSecret: first } = await signInWithDevice();
    const lost = await renewOk(sid, first);
    const retried = await renewOk(sid, first);
    await renewOk(sid, retried.deviceSecret);
    expect(await renew(sid, lost.deviceSecret)).toEqual(INVALID);
  });

  test("re-derives the roles from the database", async () => {
    const { userId, sid, deviceSecret } = await signInWithDevice();
    await h.setMembershipRolesWithoutRevoke(userId, ["Admin"]);
    const renewed = await renewOk(sid, deviceSecret);
    expect(renewed.user?.roles).toEqual(["Admin"]);
    expect(jose.decodeJwt(renewed.token)["roles"]).toEqual(["Admin"]);
  });

  test("two concurrent renewals leave exactly one valid chain", async () => {
    const { sid, deviceSecret } = await signInWithDevice();
    const results = await Promise.all([renew(sid, deviceSecret), renew(sid, deviceSecret)]);
    // A renewal reading after the other one committed counts as a retry with the previous secret.
    const answered = results.flatMap(({ body }) => body.deviceSecret ?? []);
    expect(answered.length).toBeGreaterThanOrEqual(1);
    const { deviceSecretHash } = await sessionRow(sid);
    const valid = answered.filter((secret) => sha256(secret) === deviceSecretHash);
    expect(valid).toHaveLength(1);
    await renewOk(sid, valid[0] ?? "");
    expect(await renew(sid, deviceSecret)).toEqual(INVALID);
  });

  test("an unknown secret or malformed body gets the same 401", async () => {
    const { sid } = await signInWithDevice();
    expect(await renew(sid, "not-the-secret")).toEqual(INVALID);
    expect(await renew("not-a-session-id", "not-the-secret")).toEqual(INVALID);
    expect(await renew(sid)).toEqual(INVALID);
  });

  test("refused renewals use up the rate limit, successful ones do not", async () => {
    const { sid, deviceSecret } = await signInWithDevice();
    renewLimiter = createInMemoryLoginRateLimiter(2);
    let secret = deviceSecret;
    for (let round = 0; round < 4; round += 1) {
      secret = (await renewOk(sid, secret)).deviceSecret;
    }
    expect(await renew(sid, "guess-1")).toEqual(INVALID);
    expect(await renew(sid, "guess-2")).toEqual(INVALID);

    const limited = await renew(sid, secret);
    expect(limited.status).toBe(429);
    expect(limited.body.token).toBeUndefined();
  });
});

test("the instant a session expires is already over, for its token and its secret", async () => {
  const { userId, sid, deviceSecret } = await signInWithDevice();
  const { expiresAt } = await sessionRow(sid);
  const outcomesAt = async (now: Temporal.Instant) => {
    const callbacks = createSessionCallbacks({ db: stack.db, clock: { now: () => now } });
    const checked = await callbacks.sessionChecker(sid, userId);
    const renewed = await callbacks.sessionRenewer({ sessionId: sid, deviceSecret });
    return [typeof checked === "string" ? checked : checked.status, renewed.kind];
  };
  const lastInstant = Temporal.Instant.fromEpochMilliseconds(expiresAt.epochMilliseconds);
  expect(await outcomesAt(lastInstant)).toEqual(["expired", "invalid"]);
  expect(await outcomesAt(lastInstant.subtract({ milliseconds: 1 }))).toEqual(["live", "renewed"]);
});

describe("the secret is refused after", () => {
  test.each<[end: string, act: (device: Device) => Promise<unknown>]>([
    [
      "the tenant began to be destroyed",
      async () => {
        tenantStatus = "destroying";
      },
    ],
    ["a logout", async ({ token }) => expect(await app.logout(token)).toBe("200")],
    [
      "the end of the session",
      ({ sid }) => {
        const expiresAt = Temporal.Now.instant().subtract({ seconds: 1 });
        return updateMany(stack.db, userSessionTable, { expiresAt }, { id: sid });
      },
    ],
    [
      "a password change on another device",
      async (device) => {
        const { token } = await signInAgain(device);
        const passwords = { oldPassword: PASSWORD, newPassword: "second-password-long" };
        expect(await app.writeOutcome(token, AuthHandlers.changePassword, passwords)).toBe("200");
      },
    ],
    // The event-store delete leaves the session live, so only the membership check can refuse.
    [
      "the loss of the membership",
      ({ userId }) => deleteMembershipViaEventStore(stack.db, { userId, tenantId: TENANT }),
    ],
  ])("%s", async (_end, act) => {
    const device = await signInWithDevice();
    await act(device);
    expect(await renew(device.sid, device.deviceSecret)).toEqual(INVALID);
  });
});
