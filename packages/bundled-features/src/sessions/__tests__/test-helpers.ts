import { beforeAll, beforeEach, expect } from "bun:test";
import { randomBytes } from "node:crypto";
import type { AuthRoutesConfig, SessionCreator } from "@cosmicdrift/kumiko-framework/api";
import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  createLateBoundHolder,
  createTestEnvelopeCipher,
  emptyStackBeforeEachTest,
  outcomeOf,
  seedRows,
  setupTestStackForSuite,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack, TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as jose from "jose";
import { PASSWORD, storedAccount } from "../../__tests__/account-stage.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { setMembershipRolesViaEventStore } from "../../tenant/testing.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserHandlers } from "../../user/index.ts";
import type { UserStatus } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createSessionsFeature } from "../feature.ts";
import { userSessionTable } from "../schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../session-callbacks.ts";
import { SESSION_REVOKED_EVENT_QN, sessionRevokedSchema } from "../session-revoked-event.ts";
import { sessionCallbacksFromLateBound, withMintedSession } from "../testing.ts";

export type LoginResult = {
  readonly token: string;
  readonly sid: string;
};

// Used outside this folder too. `sessionCreator` is only needed when the suite wires a real
// sessionChecker: auth-middleware then rejects the sidless systemAdmin that seedUser acts as.
export function makeSessionHelpers(
  stack: TestStack,
  tenantId: TenantId,
  sessionCreator?: SessionCreator,
) {
  const systemActor = async () =>
    sessionCreator
      ? await withMintedSession(sessionCreator, TestUsers.systemAdmin)
      : TestUsers.systemAdmin;

  return {
    async seedUser(
      email: string,
      password: string,
      opts?: { roles?: readonly string[] },
    ): Promise<{ userId: string }> {
      const hash = await hashPassword(password);
      const actor = await systemActor();
      const created = await stack.http.writeOk<{ id: string }>(
        UserHandlers.create,
        { email, passwordHash: hash, displayName: email.split("@")[0] ?? "u" },
        actor,
      );
      await seedTenantMembership(stack.db, {
        userId: created.id,
        tenantId,
        roles: opts?.roles ?? ["User"],
      });
      return { userId: created.id };
    },

    /** Real handler path; revokes every session of the target user. */
    async updateMemberRoles(userId: string, roles: readonly string[]): Promise<void> {
      await stack.http.writeOk(
        TenantHandlers.updateMemberRoles,
        { userId, tenantId, roles },
        await systemActor(),
      );
    },

    setUserStatus(userId: string, status: UserStatus): Promise<void> {
      return updateUserViaEventStore(stack.db, userId, { status });
    },

    /** Event-store write that, unlike updateMemberRoles, leaves live sessions untouched. */
    setMembershipRolesWithoutRevoke(
      userId: string,
      roles: readonly string[],
      targetTenantId: TenantId = tenantId,
    ): Promise<void> {
      return setMembershipRolesViaEventStore(stack.db, { userId, tenantId: targetTenantId, roles });
    },

    async login(email: string, password: string, userAgent?: string): Promise<LoginResult> {
      const res = await stack.http.raw(
        "POST",
        "/api/auth/login",
        { email, password },
        userAgent ? { "User-Agent": userAgent } : {},
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { token: string };
      const payload = jose.decodeJwt(body.token);
      const sid = payload.jti;
      if (typeof sid !== "string") {
        throw new Error("login did not emit a sid — is sessions wired?");
      }
      return { token: body.token, sid };
    },

    /** POST with `Authorization: Bearer ${token}`. Body is JSON-serialised. */
    authedPost(path: string, token: string, body?: unknown): Promise<Response> {
      return stack.http.raw("POST", path, body, { Authorization: `Bearer ${token}` });
    },
  };
}

// The tenant of TestUsers.systemAdmin: a user created in one tenant and updated in another lands on
// two streams, and the optimistic lock then fails.
export const TENANT: TenantId = testTenantId(1);
export const OTHER_TENANT: TenantId = testTenantId(2);
export { PASSWORD };

export type Member = LoginResult & { readonly userId: string; readonly email: string };

export type SessionRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  readonly lastSeenAt: Temporal.Instant | null;
  readonly revokedAt: Temporal.Instant | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly deviceSecretHash: string | null;
};

/** A config with the cipher that every suite mounting the config feature needs. */
export function configContext() {
  const configEncryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  return { configResolver: createConfigResolver({ cipher: configEncryption }), configEncryption };
}

/** One app with password login and live session checks per call, emptied before each test. */
export function sessionsSuite({
  features = [],
  tenant,
  auth,
  ...stackOptions
}: Partial<TestStackOptions> & {
  readonly tenant?: Parameters<typeof createTenantFeature>[0];
  readonly auth?: Pick<AuthRoutesConfig, "sessionRenewRateLimit">;
} = {}) {
  const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");
  const stack = setupTestStackForSuite(() => ({
    ...stackOptions,
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(tenant),
      createAuthEmailPasswordFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      ...features,
    ],
    extraContext: configContext(),
    authConfig: {
      ...sessionCallbacksFromLateBound(callbacks).asAuthConfig(),
      ...auth,
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
  }));
  beforeAll(() => callbacks.set(createSessionCallbacks({ db: stack.db })));
  emptyStackBeforeEachTest(stack);
  // Logins are limited per IP and all of a file's tests share the "unknown" one.
  beforeEach(() => stack.redis.flushNamespace());

  const sessionCreator: SessionCreator = (user, meta) => callbacks.get().sessionCreator(user, meta);
  const h = makeSessionHelpers(stack, TENANT, sessionCreator);

  /** One more session of the same user. */
  const signInAgain = async (
    { userId, email }: Pick<Member, "userId" | "email">,
    userAgent?: string,
  ) => ({
    userId,
    email,
    ...(await h.login(email, PASSWORD, userAgent)),
  });

  const query = (token: string, type: string, payload: object = {}) =>
    h.authedPost("/api/query", token, { type, payload });
  const write = (token: string, type: string, payload: object = {}) =>
    h.authedPost("/api/write", token, { type, payload });

  async function dataOf<T>(pending: Promise<Response>): Promise<T> {
    const response = await pending;
    expect(response.status).toBe(200);
    const body: { data: T } = await response.json();
    return body.data;
  }

  const sessionsOf = async (...userIds: readonly string[]) =>
    (await selectMany<SessionRow>(stack.db, userSessionTable)).filter((row) =>
      userIds.includes(row.userId),
    );

  return {
    stack,
    h,
    callbacks,
    sessionCreator,

    /** A new user of the tenant, signed in with `PASSWORD`. */
    async signUp(roles: readonly string[] = ["User"], tenantId = TENANT): Promise<Member> {
      const account = await storedAccount(stack, { roles, tenants: [tenantId] });
      return signInAgain({ userId: account.id, email: account.email });
    },
    signInAgain,
    /** Writes as the platform operator. A session per call: a cached one dies with each reset. */
    async writeAsOperator(type: string, payload: object): Promise<void> {
      const operator = await withMintedSession(sessionCreator, TestUsers.systemAdmin);
      await stack.http.writeOk(type, payload, operator);
    },

    queryOutcome: async (token: string, type: string, payload?: object) =>
      outcomeOf(await query(token, type, payload)),
    writeOutcome: async (token: string, type: string, payload?: object) =>
      outcomeOf(await write(token, type, payload)),
    queryData: <T>(token: string, type: string, payload?: object) =>
      dataOf<T>(query(token, type, payload)),
    writeData: <T>(token: string, type: string, payload?: object) =>
      dataOf<T>(write(token, type, payload)),
    /** "200" while the token is accepted, else the status with the checker's reason. */
    whoAmI: async (token: string) => outcomeOf(await query(token, "user:query:user:me")),
    logout: async (token: string) => outcomeOf(await h.authedPost("/api/auth/logout", token)),
    getSession: (token: string) =>
      stack.http.raw("GET", "/api/auth/session", undefined, { Authorization: `Bearer ${token}` }),

    sessionsOf,
    liveSidsOf: async (...userIds: readonly string[]) =>
      (await sessionsOf(...userIds)).filter((row) => row.revokedAt === null).map((row) => row.id),
    async sessionRow(sid: string): Promise<SessionRow> {
      const row = await fetchOne<SessionRow>(stack.db, userSessionTable, { id: sid });
      if (!row) throw new Error(`no session row ${sid}`);
      return row;
    },
    /** Payloads of the session-revoked events, oldest first, their session ids sorted. */
    async revocations() {
      const events = await storedEvents(stack.db, { type: SESSION_REVOKED_EVENT_QN });
      return events.map(({ payload }) => {
        const revocation = sessionRevokedSchema.parse(payload);
        return { ...revocation, sessionIds: [...revocation.sessionIds].sort() };
      });
    },
    /** Rows written directly, live for one more hour unless `rows` says otherwise. */
    async seedSessions(rows: readonly Partial<SessionRow>[]): Promise<void> {
      const now = Temporal.Now.instant();
      const defaults = { tenantId: TENANT, createdAt: now, expiresAt: now.add({ hours: 1 }) };
      await seedRows(
        stack.db,
        userSessionTable,
        rows.map((row) => ({ id: generateId(), userId: generateId(), ...defaults, ...row })),
      );
    },
  };
}
