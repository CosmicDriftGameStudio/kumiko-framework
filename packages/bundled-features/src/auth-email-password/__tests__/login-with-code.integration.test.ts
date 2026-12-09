// Code login over the real stack: request-login-code mails a 6-digit code, login-with-code
// answers with the same shapes as POST /auth/login.

import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { markCredentialsChanged } from "../../shared/credentials-epoch.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserHandlers } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthErrors, AuthHandlers, AuthQueries } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const emailTransport = createInMemoryTransport();
const systemAdmin = TestUsers.systemAdmin;
const TENANT_ID = "00000000-0000-4000-8000-000000000001";
const PLATFORM_TITLE = "Plattform Status";
const loginCodePage = "https://app.example.com/login";

let stack: TestStack;
// The mfaStatusChecker stub challenges only this user, so one stack covers both outcomes.
let mfaUserId: string | null = null;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });

  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      ...authMailRendererFeatures({ title: PLATFORM_TITLE }),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthEmailPasswordFeature({
        loginMethods: ["password", "code"],
        loginCode: { appUrl: loginCodePage },
        mfaStatusChecker: async (_ctx, userId) =>
          userId === mfaUserId
            ? { required: true, challengeToken: "challenge-for-test" }
            : { required: false },
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: resolver,
      configEncryption: encryption,
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      loginErrorStatusMap: { [AuthErrors.invalidLoginCode]: 422 },
      loginCode: {
        requestHandler: AuthHandlers.requestLoginCode,
        loginHandler: AuthHandlers.loginWithCode,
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
});

async function seedUser(email: string): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, displayName: email.split("@")[0] ?? "user" },
    systemAdmin,
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TENANT_ID,
    roles: ["User"],
  });
  return created.id;
}

type RequestAnswer = { isSuccess: boolean; requestId?: string };

async function requestCode(email: string): Promise<{ status: number; body: RequestAnswer }> {
  const res = await stack.http.raw("POST", "/api/auth/request-login-code", { email });
  return { status: res.status, body: (await res.json()) as RequestAnswer };
}

async function loginWithCode(requestId: string, code: string): Promise<Response> {
  return stack.http.raw("POST", "/api/auth/login-with-code", { requestId, code });
}

function codeFromSentMail(): string {
  const sent = emailTransport.sent[0];
  if (!sent) throw new Error("no email sent");
  const match = /\b(\d{6})\b/.exec(sent.text ?? "");
  if (!match?.[1]) throw new Error("no 6-digit code in the mail");
  return match[1];
}

async function requestedId(email: string): Promise<string> {
  const { body } = await requestCode(email);
  if (body.requestId === undefined) throw new Error("no requestId");
  return body.requestId;
}

describe("POST /auth/request-login-code + /auth/login-with-code", () => {
  test("known address: the mail carries the code and a link, the code signs in", async () => {
    const userId = await seedUser("alice@example.com");

    const requestId = await requestedId("alice@example.com");

    expect(emailTransport.sent).toHaveLength(1);
    const sent = emailTransport.sent[0];
    if (!sent) throw new Error("no email sent");
    expect(sent.to).toBe("alice@example.com");
    expect(sent.text).toContain(`${loginCodePage}?requestId=${requestId}#code=`);

    const res = await loginWithCode(requestId, codeFromSentMail());
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      isSuccess: boolean;
      token: string;
      user: { id: string; tenantId: string };
    };
    expect(body.isSuccess).toBe(true);
    expect(body.user.id).toBe(userId);
    expect(body.user.tenantId).toBe(TENANT_ID);
    expect(res.headers.get("set-cookie")).toContain("kumiko_auth");
  });

  test("a code mail requested anonymously carries the platform brand in its header", async () => {
    await seedUser("brand@example.com");

    await requestedId("brand@example.com");

    expect(emailTransport.sent[0]?.text).toContain(PLATFORM_TITLE);
  });

  test("a code works once", async () => {
    await seedUser("once@example.com");
    const requestId = await requestedId("once@example.com");
    const code = codeFromSentMail();

    expect((await loginWithCode(requestId, code)).status).toBe(200);
    const replay = await loginWithCode(requestId, code);

    expect(replay.status).toBe(422);
    expect((await replay.json()).error?.details?.reason).toBe(AuthErrors.invalidLoginCode);
  });

  test("a wrong code fails with the generic error and does not consume the right one", async () => {
    await seedUser("wrong@example.com");
    const requestId = await requestedId("wrong@example.com");
    const code = codeFromSentMail();
    const wrong = code === "000000" ? "000001" : "000000";

    const failed = await loginWithCode(requestId, wrong);

    expect(failed.status).toBe(422);
    expect((await failed.json()).error?.details?.reason).toBe(AuthErrors.invalidLoginCode);
    expect((await loginWithCode(requestId, code)).status).toBe(200);
  });

  test("an unknown address gets the same answer shape and no mail", async () => {
    await seedUser("known@example.com");
    const known = await requestCode("known@example.com");
    emailTransport.sent.length = 0;

    const unknown = await requestCode("ghost@example.com");

    expect(unknown.status).toBe(known.status);
    expect(Object.keys(unknown.body).sort()).toEqual(Object.keys(known.body).sort());
    expect(unknown.body.requestId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(emailTransport.sent).toHaveLength(0);

    const failed = await loginWithCode(unknown.body.requestId ?? "", "123456");
    expect(failed.status).toBe(422);
  });

  test("a user with a second factor gets an MFA challenge and no cookie", async () => {
    mfaUserId = await seedUser("totp@example.com");
    const requestId = await requestedId("totp@example.com");

    const res = await loginWithCode(requestId, codeFromSentMail());

    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.json()).toEqual({
      isSuccess: true,
      mfaRequired: true,
      challengeToken: "challenge-for-test",
    });
  });

  test("login-options reports the offered methods", async () => {
    const options = await stack.http.queryOk<{ loginMethods: string[] }>(
      AuthQueries.loginOptions,
      {},
      systemAdmin,
    );
    expect(options.loginMethods).toEqual(["password", "code"]);
  });

  test("a credentials change between the code check and the session refuses the login", async () => {
    const userId = await seedUser("race@example.com");
    await updateUserViaEventStore(stack.db, userId, { emailVerified: true });
    const requestId = await requestedId("race@example.com");
    const code = codeFromSentMail();
    const redis = stack.redis.redis;
    const realDel = redis.del.bind(redis);
    // The code verifier's last call is the failure-counter reset; the change lands right after it.
    const delSpy = spyOn(redis, "del").mockImplementation(((...keys: string[]) =>
      realDel(...keys).then(async (removed) => {
        const stampedAt = Date.now();
        await markCredentialsChanged(redis, userId, stampedAt);
        while (Date.now() <= stampedAt) await new Promise((resolve) => setTimeout(resolve, 1));
        return removed;
      })) as typeof redis.del);

    try {
      const res = await loginWithCode(requestId, code);

      expect(res.status).toBe(422);
      expect((await res.json()).error?.details?.reason).toBe(AuthErrors.invalidCredentials);
      expect(res.headers.get("set-cookie")).toBeNull();
    } finally {
      delSpy.mockRestore();
    }
  });
});
