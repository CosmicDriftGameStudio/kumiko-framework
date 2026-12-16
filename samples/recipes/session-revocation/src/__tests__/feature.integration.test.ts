// Session Revocation Sample — Integration Test
//
// Drives the wiring from the sample's comment snippet end-to-end against
// real HTTP + DB + Redis. If a reader copies the buildServer({...}) block
// verbatim, the resulting app behaves like this test asserts.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  AuthHandlers,
  createAuthEmailPasswordFeature,
  hashPassword,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import type { SessionCallbacks } from "@cosmicdrift/kumiko-bundled-features/sessions";
import {
  sessionCallbacksFromLateBound,
  withMintedSession,
} from "@cosmicdrift/kumiko-bundled-features/sessions/testing";
import {
  createTenantFeature,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature, UserHandlers } from "@cosmicdrift/kumiko-bundled-features/user";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createLateBoundHolder } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as jose from "jose";
import { createSessionCallbacks, createSessionsFeature } from "../feature";

const TENANT: TenantId = testTenantId(1);

let stack: TestStack;
const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");

beforeAll(async () => {
  const bound = sessionCallbacksFromLateBound(callbacks);
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
    ],
    authConfig: {
      ...bound.asAuthConfig(),
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
  });
  callbacks.set(createSessionCallbacks({ db: stack.db }));

  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

async function signIn(email: string): Promise<{ token: string; sessionId: string }> {
  const hash = await hashPassword("super-long-password");
  const actor = await withMintedSession(
    (user, meta) => callbacks.get().sessionCreator(user, meta),
    TestUsers.systemAdmin,
  );
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash: hash, displayName: "Demo" },
    actor,
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TENANT,
    roles: ["User"],
  });

  const loginRes = await stack.http.raw("POST", "/api/auth/login", {
    email,
    password: "super-long-password",
  });
  expect(loginRes.status).toBe(200);
  const { token } = (await loginRes.json()) as { token: string };
  return { token, sessionId: String(jose.decodeJwt(token).jti) };
}

describe("session-revocation sample wiring", () => {
  test("end-to-end: login, use, logout, reject", async () => {
    const { token } = await signIn("demo@example.com");
    expect(jose.decodeJwt(token).jti).toBeTypeOf("string");

    const beforeLogout = await stack.http.raw(
      "POST",
      "/api/query",
      { type: "user:query:user:me", payload: {} },
      { Authorization: `Bearer ${token}` },
    );
    expect(beforeLogout.status).toBe(200);

    const logout = await stack.http.raw("POST", "/api/auth/logout", undefined, {
      Authorization: `Bearer ${token}`,
    });
    expect(logout.status).toBe(200);

    const afterLogout = await stack.http.raw(
      "POST",
      "/api/query",
      { type: "user:query:user:me", payload: {} },
      { Authorization: `Bearer ${token}` },
    );
    expect(afterLogout.status).toBe(401);
  });

  test("a native app renews its token with a device secret until the session is signed out", async () => {
    const { token, sessionId } = await signIn("phone@example.com");
    const device = await stack.http.raw(
      "POST",
      "/api/auth/session/device",
      {},
      { Authorization: `Bearer ${token}` },
    );
    expect(device.status).toBe(200);
    const { deviceSecret } = (await device.json()) as { deviceSecret: string };

    const renewed = await stack.http.raw("POST", "/api/auth/session/renew", {
      sessionId,
      deviceSecret,
    });
    expect(renewed.status).toBe(200);
    const next = (await renewed.json()) as { token: string; deviceSecret: string };
    expect(jose.decodeJwt(next.token).jti).toBe(sessionId);
    expect(next.deviceSecret).not.toBe(deviceSecret);

    await stack.http.raw("POST", "/api/auth/logout", undefined, {
      Authorization: `Bearer ${next.token}`,
    });
    const afterLogout = await stack.http.raw("POST", "/api/auth/session/renew", {
      sessionId,
      deviceSecret: next.deviceSecret,
    });
    expect(afterLogout.status).toBe(401);
  });
});
