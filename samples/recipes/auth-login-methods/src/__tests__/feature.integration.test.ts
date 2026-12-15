// Auth Login Methods Sample: Integration Test
//
// A passwordless app (loginMethods: ["code"]) with passkeys, driven over real HTTP:
// mailed code -> session, passkey registration -> passkey login, and the app-owned
// confirmation flow built on createEmailLoginCodeStore.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  AuthErrors,
  AuthHandlers,
  AuthQueries,
  createAuthEmailPasswordFeature,
  LOGIN_LINK_SESSION_EXCHANGE_METHOD,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { seedUserWithOptionalPassword } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import {
  AuthPasskeyHandlers,
  createAuthPasskeyFeature,
} from "@cosmicdrift/kumiko-bundled-features/auth-passkey";
import { createSoftAuthenticator } from "@cosmicdrift/kumiko-bundled-features/auth-passkey/testing";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  notificationPreferencesTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import {
  createTenantFeature,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature, UserHandlers } from "@cosmicdrift/kumiko-bundled-features/user";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createSensitiveActionFeature, SensitiveActionHandlers } from "../feature";

const TENANT: TenantId = testTenantId(1);
const RP_ID = "example.test";
const ORIGIN = "https://login.example.test";

const emailTransport = createInMemoryTransport();
const deliveredConfirmationCodes: { userId: string; code: string }[] = [];

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher();
  configureEntityFieldEncryption(encryption);

  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthEmailPasswordFeature({
        loginMethods: ["code"],
        loginLink: { appUrl: "https://app.example.test/login/link", landingPath: "/offers" },
      }),
      createAuthPasskeyFeature({ rpId: RP_ID, rpName: "Kumiko Sample", origins: [ORIGIN] }),
      createSensitiveActionFeature({
        deliverCode: async (userId, code) => {
          deliveredConfirmationCodes.push({ userId, code });
        },
      }),
    ],
    extraContext: (deps) => createDeliveryTestContext(deps),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginErrorStatusMap: {
        [AuthErrors.invalidLoginCode]: 422,
        [AuthErrors.invalidLoginLink]: 422,
      },
      loginLink: {
        requestHandler: AuthHandlers.requestLoginLink,
        infoHandler: AuthQueries.loginLinkInfo,
      },
      sessionExchangeHandlers: {
        [LOGIN_LINK_SESSION_EXCHANGE_METHOD]: AuthHandlers.loginWithLink,
      },
      loginCode: {
        requestHandler: AuthHandlers.requestLoginCode,
        loginHandler: AuthHandlers.loginWithCode,
      },
      passkey: {
        optionsHandler: AuthPasskeyHandlers.loginOptions,
        verifyHandler: AuthPasskeyHandlers.loginVerify,
      },
    },
  });

  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  // setupTestStack does not run boot seeds; a real app seeds at boot.
  await seedNotificationTemplates(stack.db, stack.registry);
});

afterAll(async () => {
  await stack.cleanup();
  configureEntityFieldEncryption(undefined);
});

beforeEach(() => {
  emailTransport.sent.length = 0;
  deliveredConfirmationCodes.length = 0;
});

// Passwordless: the account has no password hash at all.
async function seedPasswordlessUser(email: string): Promise<SessionUser> {
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, displayName: email.split("@")[0] ?? "user" },
    TestUsers.systemAdmin,
  );
  await seedTenantMembership(stack.db, { userId: created.id, tenantId: TENANT, roles: ["User"] });
  return { ...TestUsers.user, id: created.id, tenantId: TENANT };
}

// Adding a passkey needs a confirmed address; a passwordless account confirms with a code from its mailbox.
async function seedConfirmedPasswordlessUser(email: string): Promise<SessionUser> {
  const { id } = await seedUserWithOptionalPassword(stack.db, {
    email,
    displayName: email.split("@")[0] ?? "user",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: TENANT, roles: ["User"] });
  return { ...TestUsers.user, id, tenantId: TENANT };
}

function codeFromSentMail(): string {
  const sent = emailTransport.sent[0];
  const match = /\b(\d{3}) (\d{3})\b/.exec(sent?.text ?? "");
  if (!match?.[1] || !match[2]) throw new Error("no grouped 6-digit code in the mail");
  return `${match[1]}${match[2]}`;
}

describe("code login without a password", () => {
  test("request a code, read it from the mail, sign in", async () => {
    const user = await seedPasswordlessUser("code@example.com");

    const requested = await stack.http.raw("POST", "/api/auth/request-login-code", {
      email: "code@example.com",
    });
    expect(requested.status).toBe(200);
    const { requestId } = (await requested.json()) as { requestId: string };
    expect(emailTransport.sent).toHaveLength(1);
    expect(emailTransport.sent[0]?.to).toBe("code@example.com");

    const login = await stack.http.raw("POST", "/api/auth/login-with-code", {
      requestId,
      code: codeFromSentMail(),
    });
    expect(login.status).toBe(200);
    expect(login.headers.get("set-cookie")).toContain("kumiko_auth");
    const session = (await login.json()) as { token: string; user: { id: string } };
    expect(session.token).toBeTypeOf("string");
    expect(session.user.id).toBe(user.id);
  });

  test("a wrong code is rejected", async () => {
    await seedPasswordlessUser("wrong@example.com");
    const requested = await stack.http.raw("POST", "/api/auth/request-login-code", {
      email: "wrong@example.com",
    });
    const { requestId } = (await requested.json()) as { requestId: string };
    const wrong = codeFromSentMail() === "000000" ? "000001" : "000000";

    const login = await stack.http.raw("POST", "/api/auth/login-with-code", {
      requestId,
      code: wrong,
    });
    expect(login.status).toBe(422);
  });

  test("password login is not offered", async () => {
    const login = await stack.http.raw("POST", "/api/auth/login", {
      email: "code@example.com",
      password: "whatever-long-enough",
    });
    expect(login.status).toBe(404);
  });
});

describe("sign-in link for an account the app created", () => {
  test("the app issues a link, the click signs in once, the second click is rejected", async () => {
    const user = await seedPasswordlessUser("link@example.com");
    // The system identity is in-process only, so the app calls the handler directly.
    const issued = await stack.dispatcher.write(
      AuthHandlers.issueLoginLink,
      { userId: user.id },
      createSystemUser(TENANT),
    );
    if (!issued.isSuccess) throw new Error("issue-login-link failed");
    const { url } = issued.data as { url: string };
    const token = new URL(url).searchParams.get("token");
    if (!token) throw new Error("issued url carries no token");
    expect(emailTransport.sent).toHaveLength(0);

    // What the login-link page asks before the click: a name to greet and the expiry, no address.
    // Asking does not use the link up.
    const peek = async () => {
      const res = await stack.http.raw("POST", "/api/auth/login-link-info", { token });
      return (await res.json()) as {
        data: { state: string; accountName?: string; expiresAt?: string };
      };
    };
    const before = (await peek()).data;
    expect(before.state).toBe("valid");
    expect(before.accountName).toBe("link");
    expect(typeof before.expiresAt).toBe("string");

    const exchange = () =>
      stack.http.raw("POST", "/api/auth/session-exchange", {
        method: LOGIN_LINK_SESSION_EXCHANGE_METHOD,
        payload: { token },
      });
    const first = await exchange();
    expect(first.status).toBe(200);
    expect(first.headers.get("set-cookie")).toContain("kumiko_auth");
    expect(((await first.json()) as { user: { id: string } }).user.id).toBe(user.id);

    expect((await exchange()).status).toBe(422);
    expect((await peek()).data.state).toBe("expired");
  });
});

describe("passkey", () => {
  test("register a passkey, then sign in with it", async () => {
    const user = await seedConfirmedPasswordlessUser("passkey@example.com");
    const authenticator = createSoftAuthenticator(RP_ID);

    const confirmation = await stack.http.writeOk<{ requestId: string }>(
      AuthPasskeyHandlers.registerCodeRequest,
      {},
      user,
    );
    const start = await stack.http.writeOk<{ options: { challenge: string } }>(
      AuthPasskeyHandlers.registerOptions,
      {},
      user,
    );
    await stack.http.writeOk(
      AuthPasskeyHandlers.registerVerify,
      {
        response: authenticator.register(start.options, ORIGIN),
        name: "Laptop",
        emailRequestId: confirmation.requestId,
        emailCode: codeFromSentMail(),
      },
      user,
    );

    const optionsRes = await stack.http.raw("POST", "/api/auth/passkey/login-options", {});
    expect(optionsRes.status).toBe(200);
    const { challengeId, options } = (await optionsRes.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const verifyRes = await stack.http.raw("POST", "/api/auth/passkey/login-verify", {
      challengeId,
      response: authenticator.assert(options, { origin: ORIGIN }),
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.headers.get("set-cookie")).toContain("kumiko_auth");
    const session = (await verifyRes.json()) as { token: string; user: { id: string } };
    expect(session.user.id).toBe(user.id);
  });
});

describe("app-owned confirmation flow", () => {
  test("the code from the callback confirms once, for the issuing user only", async () => {
    const owner = await seedPasswordlessUser("owner@example.com");
    const other = await seedPasswordlessUser("other@example.com");

    const { requestId } = await stack.http.writeOk<{ requestId: string }>(
      SensitiveActionHandlers.requestConfirmation,
      {},
      owner,
    );
    const delivered = deliveredConfirmationCodes[0];
    if (!delivered) throw new Error("no code delivered");
    expect(delivered.userId).toBe(owner.id);

    const asOther = await stack.http.writeOk<{ confirmed: boolean }>(
      SensitiveActionHandlers.confirm,
      { requestId, code: delivered.code },
      other,
    );
    expect(asOther.confirmed).toBe(false);

    const second = await stack.http.writeOk<{ requestId: string }>(
      SensitiveActionHandlers.requestConfirmation,
      {},
      owner,
    );
    const secondCode = deliveredConfirmationCodes[1]?.code ?? "";
    const confirmed = await stack.http.writeOk<{ confirmed: boolean }>(
      SensitiveActionHandlers.confirm,
      { requestId: second.requestId, code: secondCode },
      owner,
    );
    expect(confirmed.confirmed).toBe(true);

    const replay = await stack.http.writeOk<{ confirmed: boolean }>(
      SensitiveActionHandlers.confirm,
      { requestId: second.requestId, code: secondCode },
      owner,
    );
    expect(replay.confirmed).toBe(false);
  });
});
