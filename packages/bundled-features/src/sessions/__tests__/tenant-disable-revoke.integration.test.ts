import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import type { SessionCreator } from "@cosmicdrift/kumiko-framework/api";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createLateBoundHolder,
  createTestEnvelopeCipher,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthErrors, AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserHandlers } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { createSessionsFeature } from "../feature.ts";
import { userSessionEntity, userSessionTable } from "../schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../session-callbacks.ts";
import { SESSION_REVOKED_EVENT_QN, sessionRevokedSchema } from "../session-revoked-event.ts";
import { sessionCallbacksFromLateBound, withMintedSession } from "../testing.ts";
import { makeSessionHelpers } from "./test-helpers.ts";

// Disabling a tenant must cut the members' already-issued JWTs of that tenant at once, close their
// live streams (session-revoked event) and leave their sessions in other tenants alone.

const PASSWORD = "first-password";

let stack: TestStack;
let h: ReturnType<typeof makeSessionHelpers>;
let sessionCreator: SessionCreator;
const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");

// A cached sid from an earlier test would dangle after the per-test session truncation, so every
// test mints its own operator session.
async function mintSystemAdmin(): Promise<SessionUser> {
  return withMintedSession(sessionCreator, TestUsers.systemAdmin);
}

const encryptionKey = randomBytes(32).toString("base64");

const TENANT_A: TenantId = testTenantId(1);
const TENANT_B: TenantId = testTenantId(2);

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(encryptionKey);
  const resolver = createConfigResolver({ cipher: encryption });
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
    extraContext: { configResolver: resolver, configEncryption: encryption },
    authConfig: {
      ...bound.asAuthConfig(),
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
  });
  callbacks.set(createSessionCallbacks({ db: stack.db }));
  const creator = bound.asAuthConfig().sessionCreator;
  if (!creator) throw new Error("sessionCreator missing from bound auth config");
  sessionCreator = creator;
  h = makeSessionHelpers(stack, TENANT_A, sessionCreator);

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantTable,
    tenantMembershipsTable,
    userSessionTable,
    eventsTable,
  ]);
  await seedTenant(stack.db, { id: TENANT_A, key: "disable-a", name: "A" });
  await seedTenant(stack.db, { id: TENANT_B, key: "disable-b", name: "B" });
});

type SessionRow = { id: string; userId: string; tenantId: string; revokedAt: unknown };

async function sessionRows(): Promise<readonly SessionRow[]> {
  return selectMany<SessionRow>(stack.db, userSessionTable);
}

function whoAmI(token: string): Promise<Response> {
  return h.authedPost("/api/query", token, { type: "user:query:user:me", payload: {} });
}

async function loginPinnedTo(
  userId: string,
  email: string,
  tenantId: TenantId,
  version: number,
): Promise<{ token: string; sid: string }> {
  await stack.http.writeOk(
    UserHandlers.update,
    { id: userId, changes: { lastActiveTenantId: tenantId }, version },
    await mintSystemAdmin(),
  );
  return h.login(email, PASSWORD);
}

describe("disabling a tenant ends its members' sessions", () => {
  test("a member who belongs only to the tenant gets 401 with the token issued before", async () => {
    await h.seedUser("only-a@example.com", PASSWORD);
    const { token } = await h.login("only-a@example.com", PASSWORD);
    expect((await whoAmI(token)).status).toBe(200);

    await stack.http.writeOk(TenantHandlers.disable, { id: TENANT_A }, await mintSystemAdmin());

    expect((await whoAmI(token)).status).toBe(401);
  });

  test("a member of another tenant stays signed in there", async () => {
    const { userId } = await h.seedUser("both@example.com", PASSWORD);
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT_B, roles: ["User"] });
    const sessionB = await loginPinnedTo(userId, "both@example.com", TENANT_B, 1);
    expect((await whoAmI(sessionB.token)).status).toBe(200);

    await stack.http.writeOk(TenantHandlers.disable, { id: TENANT_A }, await mintSystemAdmin());

    expect((await whoAmI(sessionB.token)).status).toBe(200);
  });

  test("a new login during the disable is refused and leaves no session", async () => {
    const { userId } = await h.seedUser("relogin@example.com", PASSWORD);
    await stack.http.writeOk(TenantHandlers.disable, { id: TENANT_A }, await mintSystemAdmin());

    const res = await stack.http.raw("POST", "/api/auth/login", {
      email: "relogin@example.com",
      password: PASSWORD,
    });

    expect(res.ok).toBe(false);
    expect(JSON.stringify(await res.json())).toContain(AuthErrors.noMembership);
    expect((await sessionRows()).filter((row) => row.userId === userId)).toHaveLength(0);
  });

  test("disabling again ends a session that slipped in during the first disable", async () => {
    const { userId } = await h.seedUser("late@example.com", PASSWORD);
    await stack.http.writeOk(TenantHandlers.disable, { id: TENANT_A }, await mintSystemAdmin());
    await withMintedSession(sessionCreator, { id: userId, tenantId: TENANT_A, roles: ["User"] });
    const liveSessions = async () =>
      (await sessionRows()).filter((row) => row.userId === userId && row.revokedAt === null);
    expect(await liveSessions()).toHaveLength(1);

    await stack.http.writeOk(TenantHandlers.disable, { id: TENANT_A }, await mintSystemAdmin());

    expect(await liveSessions()).toHaveLength(0);
  });

  test("enabling again keeps the old token dead and a fresh login works", async () => {
    await h.seedUser("back@example.com", PASSWORD);
    const old = await h.login("back@example.com", PASSWORD);

    await stack.http.writeOk(TenantHandlers.disable, { id: TENANT_A }, await mintSystemAdmin());
    await stack.http.writeOk(TenantHandlers.enable, { id: TENANT_A }, await mintSystemAdmin());

    expect((await whoAmI(old.token)).status).toBe(401);

    const fresh = await h.login("back@example.com", PASSWORD);
    expect((await whoAmI(fresh.token)).status).toBe(200);
    const freshRow = (await sessionRows()).find((row) => row.id === fresh.sid);
    expect(freshRow?.tenantId).toBe(TENANT_A);
    expect(freshRow?.revokedAt).toBeNull();
  });

  test("only the tenant's session rows are revoked and every revoked member gets an event", async () => {
    const first = await h.seedUser("first@example.com", PASSWORD);
    const second = await h.seedUser("second@example.com", PASSWORD);
    const multi = await h.seedUser("multi@example.com", PASSWORD);
    await seedTenantMembership(stack.db, {
      userId: multi.userId,
      tenantId: TENANT_B,
      roles: ["User"],
    });
    await h.login("first@example.com", PASSWORD);
    await h.login("second@example.com", PASSWORD);
    await h.login("multi@example.com", PASSWORD);
    const multiInB = await loginPinnedTo(multi.userId, "multi@example.com", TENANT_B, 1);

    await stack.http.writeOk(TenantHandlers.disable, { id: TENANT_A }, await mintSystemAdmin());

    const rows = await sessionRows();
    const userSessionsOfTenantA = rows.filter(
      (row) =>
        row.tenantId === TENANT_A &&
        [first.userId, second.userId, multi.userId].includes(row.userId),
    );
    expect(userSessionsOfTenantA.length).toBeGreaterThanOrEqual(3);
    for (const row of userSessionsOfTenantA) expect(row.revokedAt).not.toBeNull();
    const rowB = rows.find((row) => row.id === multiInB.sid);
    expect(rowB?.tenantId).toBe(TENANT_B);
    expect(rowB?.revokedAt).toBeNull();

    const events = await selectMany(stack.db, eventsTable, { type: SESSION_REVOKED_EVENT_QN });
    const revokedUserIds = events.map(
      (event) => sessionRevokedSchema.parse(event["payload"]).userId,
    );
    for (const userId of [first.userId, second.userId, multi.userId]) {
      expect(revokedUserIds).toContain(userId);
    }
  });
});
