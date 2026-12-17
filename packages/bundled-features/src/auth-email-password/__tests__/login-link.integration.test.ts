// Login link over the real stack: an app issues a link for an existing account (no mail), the
// link signs in exactly once through POST /api/auth/session-exchange, and request-login-link
// mails a fresh link without revealing whether the address exists.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createTestEnvelopeCipher,
  resetTestTables,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { revokeAllUserCredentials } from "../../auth-foundation/credential-revoker.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { credentialsChangedSince } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { withinAccountMailBudget } from "../handlers/request-login-link.write.ts";
import { LOGIN_LINK_REQUESTED_EVENT_QN } from "../login-link-requested-event.ts";
import {
  AuthErrors,
  AuthHandlers,
  AuthQueries,
  LOGIN_LINK_SESSION_EXCHANGE_METHOD,
} from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001";
const LINK_PAGE = "https://app.example.com/login/link";
const LANDING_PATH = "/dealer/offers";
const START = "2027-01-10T08:00:00Z";

const emailTransport = createInMemoryTransport();
let stack: TestStack;
// The mfaStatusChecker stub challenges only this user, so one stack covers both outcomes.
let mfaUserId: string | null = null;
let claimWipesFactorsSinceMs: number | null = null;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));

  stack = await setupTestStack({
    now: START,
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthEmailPasswordFeature({
        loginLink: { appUrl: LINK_PAGE, tokenTtlMinutes: 60, landingPath: LANDING_PATH },
        mfaStatusChecker: async (_ctx, userId) => {
          if (userId !== mfaUserId) return { required: false };
          // A claim removes the factors of an unconfirmed account and bumps the credentials epoch
          // at once (its row writes are still uncommitted here); the stub models that.
          if (
            claimWipesFactorsSinceMs !== null &&
            (await credentialsChangedSince(stack.redis.redis, userId, claimWipesFactorsSinceMs))
          ) {
            return { required: false };
          }
          return { required: true, challengeToken: "challenge-for-test" };
        },
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      loginErrorStatusMap: { [AuthErrors.invalidLoginLink]: 422 },
      loginLink: {
        requestHandler: AuthHandlers.requestLoginLink,
        infoHandler: AuthQueries.loginLinkInfo,
      },
      sessionExchangeHandlers: {
        [LOGIN_LINK_SESSION_EXCHANGE_METHOD]: AuthHandlers.loginWithLink,
      },
    },
  });

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  await seedAuthMailTemplates(stack);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [userTable, tenantMembershipsTable, eventsTable]);
  await stack.redis.flushNamespace();
  emailTransport.sent.length = 0;
  mfaUserId = null;
  claimWipesFactorsSinceMs = null;
});

async function seedUser(email: string, status: string = USER_STATUS.Active): Promise<string> {
  const id = crypto.randomUUID();
  await seedRowViaEventStore(stack.db, userTable, {
    id,
    email,
    displayName: email.split("@")[0] ?? "user",
    emailVerified: false,
    roles: "[]",
    status,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: TENANT_ID, roles: ["User"] });
  return id;
}

// Expiry is stored as an instant and compared with the handler's clock, so the manual clock decides it.
function advanceClock(step: { hours?: number; minutes?: number; seconds?: number }): void {
  if (!stack.clock) throw new Error("test stack has no manual clock");
  stack.clock.advance(step);
}

type Issued = { kind: string; url: string; expiresAt: string };

async function issueFor(userId: string): Promise<{ token: string; issued: Issued }> {
  // The system identity is in-process only; JWTs never carry it.
  const result = await stack.dispatcher.write(
    AuthHandlers.issueLoginLink,
    { userId },
    createSystemUser(TENANT_ID),
  );
  if (!result.isSuccess) throw new Error("issue-login-link failed");
  const issued = result.data as Issued;
  const token = new URL(issued.url).searchParams.get("token");
  if (!token) throw new Error("issued url carries no token");
  return { token, issued };
}

async function redeem(token: string): Promise<Response> {
  return stack.http.raw("POST", "/api/auth/session-exchange", {
    method: LOGIN_LINK_SESSION_EXCHANGE_METHOD,
    payload: { token },
  });
}

async function expectUniformRejection(res: Response): Promise<void> {
  expect(res.status).toBe(422);
  expect(res.headers.get("set-cookie")).toBeNull();
  expect((await res.json()).error?.details?.reason).toBe(AuthErrors.invalidLoginLink);
}

type WriteBody = { isSuccess: boolean; data?: Record<string, unknown> };

async function requestLink(email: string): Promise<{ status: number; body: WriteBody }> {
  const res = await stack.http.raw("POST", "/api/auth/request-login-link", { email });
  return { status: res.status, body: (await res.json()) as WriteBody };
}

async function requestedEvents(): Promise<{ payload: Record<string, unknown> }[]> {
  const events = await selectMany(stack.db, eventsTable, {});
  return events
    .filter((event) => event["type"] === LOGIN_LINK_REQUESTED_EVENT_QN)
    .map((event) => ({ payload: event["payload"] as Record<string, unknown> }));
}

function tokenFromSentMail(): string {
  const sent = emailTransport.sent.at(-1);
  if (!sent) throw new Error("no mail sent");
  const token = /[?&]token=([\w.-]+)/.exec(sent.text ?? "")?.[1];
  if (!token) throw new Error("no token in mail");
  return token;
}

describe("issue-login-link + login-with-link", () => {
  test("an issued link signs in once with the same cookies and shape as a password login", async () => {
    const userId = await seedUser("alice@example.com");
    const { token, issued } = await issueFor(userId);

    expect(issued.url.startsWith(`${LINK_PAGE}?token=`)).toBe(true);
    expect(new URL(issued.url).searchParams.get("returnTo")).toBe(LANDING_PATH);
    expect(emailTransport.sent).toHaveLength(0);

    const res = await redeem(token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      isSuccess: boolean;
      token: string;
      user: { id: string; tenantId: string };
    };
    expect(body.isSuccess).toBe(true);
    expect(body.user.id).toBe(userId);
    expect(body.user.tenantId).toBe(TENANT_ID);
    expect(typeof body.token).toBe("string");
    expect(res.headers.get("set-cookie")).toContain("kumiko_auth");
  });

  test("a second click is rejected", async () => {
    const { token } = await issueFor(await seedUser("once@example.com"));

    expect((await redeem(token)).status).toBe(200);
    await expectUniformRejection(await redeem(token));
  });

  test("an expired link is rejected, one second before expiry it still works", async () => {
    const userId = await seedUser("late@example.com");
    const fresh = await issueFor(userId);
    advanceClock({ minutes: 59, seconds: 59 });
    expect((await redeem(fresh.token)).status).toBe(200);

    const stale = await issueFor(userId);
    advanceClock({ hours: 1, seconds: 1 });
    await expectUniformRejection(await redeem(stale.token));
  });

  test("a new link for the same user invalidates the older one", async () => {
    const userId = await seedUser("twice@example.com");
    const first = await issueFor(userId);
    const second = await issueFor(userId);

    await expectUniformRejection(await redeem(first.token));
    expect((await redeem(second.token)).status).toBe(200);
  });

  test("a restricted user is rejected with the same uniform error", async () => {
    const { token } = await issueFor(await seedUser("blocked@example.com", USER_STATUS.Restricted));

    await expectUniformRejection(await redeem(token));
  });

  test("a user with a second factor gets no session from a link", async () => {
    const userId = await seedUser("totp@example.com");
    mfaUserId = userId;
    const { token } = await issueFor(userId);

    await expectUniformRejection(await redeem(token));
  });

  test("an unknown token is rejected with the same uniform error", async () => {
    await expectUniformRejection(await redeem("not-a-real-token"));
  });

  test("issue-login-link refuses a SystemAdmin and a regular user, and an unknown account is 404", async () => {
    const userId = await seedUser("plain@example.com");
    for (const caller of [
      { id: userId, tenantId: TENANT_ID, roles: ["User"] },
      { id: userId, tenantId: TENANT_ID, roles: ["SystemAdmin"] },
    ]) {
      const denied = await stack.http.writeErr(AuthHandlers.issueLoginLink, { userId }, caller);
      expect(denied.httpStatus).toBe(403);
    }
    expect(emailTransport.sent).toHaveLength(0);

    const missing = await stack.dispatcher.write(
      AuthHandlers.issueLoginLink,
      { userId: crypto.randomUUID() },
      createSystemUser(TENANT_ID),
    );
    expect(missing.isSuccess).toBe(false);
    if (!missing.isSuccess) expect(missing.error.httpStatus).toBe(404);
  });

  test("a link issued before the credentials were revoked is dead, also after the epoch marker expired", async () => {
    const userId = await seedUser("revoked@example.com");
    const { token } = await issueFor(userId);

    await revokeAllUserCredentials(stack.registry, stack.db, userId, { redis: stack.redis.redis });
    advanceClock({ hours: 25 });

    await expectUniformRejection(await redeem(token));
  });

  test("a refused mailed link leaves a confirmed account untouched", async () => {
    const userId = await seedUser("claim-mfa@example.com");
    await updateUserViaEventStore(stack.db, userId, { emailVerified: true, passwordHash: "keep" });
    mfaUserId = userId;
    await requestLink("claim-mfa@example.com");

    await expectUniformRejection(await redeem(tokenFromSentMail()));

    const [row] = await selectMany<{ passwordHash: string | null }>(stack.db, userTable, {
      id: userId,
    });
    expect(row?.passwordHash).toBe("keep");
  });

  test("a mailed link claims a pre-registered unconfirmed account even with a factor due", async () => {
    const userId = await seedUser("owner@example.com");
    mfaUserId = userId;
    claimWipesFactorsSinceMs = Date.now();
    await requestLink("owner@example.com");

    const res = await redeem(tokenFromSentMail());

    expect(res.status).toBe(200);
    const [row] = await selectMany<{ emailVerified: boolean | null }>(stack.db, userTable, {
      id: userId,
    });
    expect(row?.emailVerified).toBe(true);
  });

  test("a mailed link is dead once the account's address changed", async () => {
    const userId = await seedUser("moved@example.com");
    await requestLink("moved@example.com");
    const token = tokenFromSentMail();

    await updateUserViaEventStore(stack.db, userId, { email: "moved-on@example.com" });

    await expectUniformRejection(await redeem(token));
  });
});

describe("request-login-link", () => {
  test("a known and an unknown address get the same answer, only the known one gets a mail", async () => {
    const userId = await seedUser("known@example.com");

    const known = await requestLink("known@example.com");
    expect(known.status).toBe(200);
    expect(known.body.isSuccess).toBe(true);
    expect(emailTransport.sent).toHaveLength(1);
    expect(emailTransport.sent[0]?.to).toBe("known@example.com");

    const unknown = await requestLink("ghost@example.com");
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
    expect(emailTransport.sent).toHaveLength(1);

    const token = tokenFromSentMail();
    expect(JSON.stringify(known.body)).not.toContain(token);
    const res = await redeem(token);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: { id: string } }).user.id).toBe(userId);
  });

  test("a restricted account gets the same answer and no mail", async () => {
    await seedUser("blocked@example.com", USER_STATUS.Restricted);

    const answer = await requestLink("blocked@example.com");

    expect(answer.status).toBe(200);
    expect(answer.body.isSuccess).toBe(true);
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("a requested link leaves an app-issued link valid, a newer request replaces an older one", async () => {
    const userId = await seedUser("replace@example.com");
    const issued = await issueFor(userId);

    await requestLink("replace@example.com");
    const firstMailed = tokenFromSentMail();
    await requestLink("replace@example.com");
    const secondMailed = tokenFromSentMail();

    await expectUniformRejection(await redeem(firstMailed));
    // Redeeming the mailed link claims the unconfirmed account, which revokes every open link, so
    // the issued one is used first.
    expect((await redeem(issued.token)).status).toBe(200);
    expect((await redeem(secondMailed)).status).toBe(200);
  });
});

describe("login-link-requested event", () => {
  test("a request by address records the account and the source, never the address", async () => {
    const userId = await seedUser("dealer@example.com");

    await stack.http.raw("POST", "/api/auth/request-login-link", {
      email: "dealer@example.com",
      source: "weekly-46",
    });

    const events = await requestedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ userId, source: "weekly-46" });
    expect(JSON.stringify(events)).not.toContain("dealer@example.com");
  });

  test("a request by the token of a dead link records the account and the source", async () => {
    const userId = await seedUser("byToken@example.com");
    const { token } = await issueFor(userId);
    expect((await redeem(token)).status).toBe(200);

    await stack.http.raw("POST", "/api/auth/request-login-link", { token, source: "weekly-47" });

    expect(emailTransport.sent).toHaveLength(1);
    const events = await requestedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ userId, source: "weekly-47" });
  });

  test("an unknown address, an unknown token and a restricted account record nothing", async () => {
    await seedUser("blocked2@example.com", USER_STATUS.Restricted);

    await requestLink("ghost@example.com");
    await requestLink("blocked2@example.com");
    await stack.http.raw("POST", "/api/auth/request-login-link", {
      token: randomBytes(32).toString("base64url"),
      source: "weekly-46",
    });

    expect(emailTransport.sent).toHaveLength(0);
    expect(await requestedEvents()).toHaveLength(0);
  });

  test("an invalid source still sends the mail and the event has no source", async () => {
    const userId = await seedUser("badsource@example.com");

    const res = await stack.http.raw("POST", "/api/auth/request-login-link", {
      email: "badsource@example.com",
      source: "not valid!",
    });

    expect(res.status).toBe(200);
    expect(emailTransport.sent).toHaveLength(1);
    const events = await requestedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ userId });
  });

  test("a request without a source records the event without one", async () => {
    const userId = await seedUser("nosource@example.com");

    await requestLink("nosource@example.com");

    expect((await requestedEvents())[0]?.payload).toEqual({ userId });
  });
});

describe("without the loginLink option", () => {
  let plain: TestStack;

  beforeAll(async () => {
    plain = await setupTestStack({
      features: [
        createConfigFeature(),
        createUserFeature(),
        createTenantFeature(),
        createAuthEmailPasswordFeature({}),
      ],
    });
  });

  afterAll(async () => {
    await plain.cleanup();
  });

  test("none of the three handlers exists", async () => {
    const userId = crypto.randomUUID();
    for (const type of [
      AuthHandlers.issueLoginLink,
      AuthHandlers.loginWithLink,
      AuthHandlers.requestLoginLink,
    ]) {
      const payload =
        type === AuthHandlers.requestLoginLink ? { email: "a@example.com" } : { userId };
      const result = await plain.dispatcher.write(type, payload, createSystemUser(TENANT_ID));
      expect(result.isSuccess).toBe(false);
      if (!result.isSuccess) expect(result.error.httpStatus).toBe(404);
    }
  });
});

type PeekBody = {
  isSuccess: boolean;
  data?: {
    state?: string;
    accountName?: string;
    expiresAt?: string;
    maskedEmail?: string;
  };
};

async function peek(token: string): Promise<{ status: number; body: PeekBody; raw: string }> {
  const res = await stack.http.raw("POST", "/api/auth/login-link-info", { token });
  const raw = await res.text();
  const body: PeekBody = JSON.parse(raw);
  return { status: res.status, body, raw };
}

describe("login-link-info (peek) and new link by token", () => {
  test("a live link shows the account name and validity and is not consumed", async () => {
    const { token } = await issueFor(await seedUser("dora@example.com"));

    const first = await peek(token);
    expect(first.status).toBe(200);
    expect(first.body.data?.state).toBe("valid");
    expect(first.body.data?.accountName).toBe("dora");
    expect(typeof first.body.data?.expiresAt).toBe("string");
    expect(first.raw).not.toContain("dora@example.com");

    expect((await peek(token)).body.data?.state).toBe("valid");
    expect((await redeem(token)).status).toBe(200);
  });

  test("an unknown token looks exactly like an expired one from outside, without any address", async () => {
    const userId = await seedUser("erik@example.com");
    const stale = await issueFor(userId);
    advanceClock({ hours: 1, seconds: 1 });

    const unknown = await peek(randomBytes(32).toString("base64url"));
    const expired = await peek(stale.token);
    expect(unknown.body.data?.state).toBe("expired");
    expect(expired.body.data?.state).toBe("expired");
    expect(expired.raw).not.toContain("erik@example.com");
  });

  test("a used link shows the masked address, never the clear text", async () => {
    const { token } = await issueFor(await seedUser("florian@example.es"));
    expect((await redeem(token)).status).toBe(200);

    const after = await peek(token);
    expect(after.body.data?.state).toBe("expired");
    expect(after.body.data?.maskedEmail).toBe("f***@e***.es");
    expect(after.raw).not.toContain("florian@example.es");
  });

  test("a new link goes to the address behind the dead link, the answer is the same for an unknown token", async () => {
    const { token } = await issueFor(await seedUser("gina@example.com"));
    expect((await redeem(token)).status).toBe(200);

    const known = await stack.http.raw("POST", "/api/auth/request-login-link", { token });
    const unknown = await stack.http.raw("POST", "/api/auth/request-login-link", {
      token: randomBytes(32).toString("base64url"),
    });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await known.json()).toEqual(await unknown.json());

    expect(emailTransport.sent).toHaveLength(1);
    expect(emailTransport.sent[0]?.to).toBe("gina@example.com");
    expect((await redeem(tokenFromSentMail())).status).toBe(200);
  });

  test("a restricted account gets neither a mask nor a new link", async () => {
    const userId = await seedUser("hugo@example.com");
    const { token } = await issueFor(userId);
    expect((await redeem(token)).status).toBe(200);
    await updateUserViaEventStore(stack.db, userId, { status: USER_STATUS.Restricted });

    const after = await peek(token);
    expect(after.body.data?.maskedEmail).toBeUndefined();
    await stack.http.raw("POST", "/api/auth/request-login-link", { token });
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("a replaced link stays unknown-looking after a revoke, also after the epoch marker expired", async () => {
    const userId = await seedUser("ida@example.com");
    const old = await issueFor(userId);
    await issueFor(userId);
    await revokeAllUserCredentials(stack.registry, stack.db, userId, { redis: stack.redis.redis });
    advanceClock({ hours: 25 });

    const after = await peek(old.token);
    const unknown = await peek(randomBytes(32).toString("base64url"));
    expect(after.body.data).toEqual(unknown.body.data);

    const sentBefore = emailTransport.sent.length;
    await stack.http.raw("POST", "/api/auth/request-login-link", { token: old.token });
    expect(emailTransport.sent).toHaveLength(sentBefore);
  });

  test("mails by token are capped per account, however many old tokens there are", async () => {
    const userId = await seedUser("jonas@example.com");
    const results: boolean[] = [];
    for (let attempt = 0; attempt < 11; attempt++) {
      results.push(await withinAccountMailBudget(stack.redis.redis, userId));
    }
    expect(results.filter(Boolean)).toHaveLength(10);
    expect(results[10]).toBe(false);
  });

  test("the per-account counter always carries a TTL, even one left without by an interrupted increment", async () => {
    const userId = await seedUser("ana@example.com");
    const key = `login-link:token-requests:${userId}`;
    await stack.redis.redis.set(key, "3");
    expect(await stack.redis.redis.ttl(key)).toBe(-1);

    expect(await withinAccountMailBudget(stack.redis.redis, userId)).toBe(true);
    expect(await stack.redis.redis.ttl(key)).toBeGreaterThan(0);
  });
});
