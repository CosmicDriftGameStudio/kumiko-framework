// composeFeatures with authOptions, booted exactly as runProdApp and runDevApp do, over real HTTP.
// Unlike the password-reset tests, which mount the feature directly, this catches an option that
// composeFeatures does not pass on: the routes still mount, but their handlers are missing.
// Mails go through delivery (ctx.notify → channel-email) into an in-memory transport.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  AuthErrors,
  AuthHandlers,
  AuthQueries,
  signToken,
  TokenPurpose,
  verifyToken,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { seedUserWithPassword } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import {
  AuthMfaHandlers,
  base32Decode,
  createAuthMfaFeature,
  mfaRequiredConfigHandle,
} from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { currentTotpCode } from "@cosmicdrift/kumiko-bundled-features/auth-mfa/testing";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createConfigResolver } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { userSessionEntity } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/testing";
import { LOCALE_HEADER_NAME } from "@cosmicdrift/kumiko-framework/api";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type FeatureDefinition,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import {
  createTestEnvelopeCipher,
  expectSuccess,
  outcomeOf,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStackOptions, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import {
  buildComposeAuthOptions,
  type ComposeFeaturesOptions,
  composeFeatures,
} from "../compose-features.ts";
import type { RunProdAppAuthOptions } from "../run-prod-app.ts";
import { resolveAuthMail } from "../run-prod-app-boot-context.ts";

// Only a locale with a registered mail bundle is negotiable; an empty one is enough.
registerMailTranslations("de", {});

const PASSWORD = "old-password-1234";
const NEW_PASSWORD = "brand-new-pw-9876";
const APP_URL = "https://app.example.com";
const MAX_ATTEMPTS = 2;

const passwordReset = {
  hmacSecret: randomBytes(32).toString("base64"),
  tokenTtlMinutes: 15,
  appUrl: `${APP_URL}/reset-password`,
};
const passwordResetRoutes = {
  requestHandler: AuthHandlers.requestPasswordReset,
  confirmHandler: AuthHandlers.resetPassword,
};

function useMailStack(
  authOptions: ComposeFeaturesOptions["authOptions"],
  routes: Partial<NonNullable<TestStackOptions["authConfig"]>>,
  appFeatures: () => FeatureDefinition[] = () => [],
) {
  const { sent, ...transport } = createInMemoryTransport();
  const stack = setupTestStackForSuite(() => ({
    features: composeFeatures(
      [
        createTemplateResolverFeature(),
        createRendererFoundationFeature(),
        createRendererMailHtmlFeature(),
        createDeliveryFeature(),
        createChannelEmailFeature({ transport, resolveEmail: async () => "unused@test.local" }),
        ...appFeatures(),
      ],
      { includeBundled: true, ...(authOptions && { authOptions }) },
    ),
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver(),
    }),
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      ...routes,
    },
  }));

  beforeAll(() => seedNotificationTemplates(stack.db, stack.registry));
  beforeEach(() => {
    sent.length = 0;
  });

  const auth = (path: string, body: object, headers?: Record<string, string>) =>
    stack.http.raw("POST", `/api/auth/${path}`, body, headers);

  return {
    stack,
    sent,
    auth,
    login: (email: string, password = PASSWORD) => auth("login", { email, password }),
    async seedUser(email: string, roles = ["User"]): Promise<SessionUser> {
      const { tenantId } = userOfNewTenant();
      const { id } = await seedUserWithPassword(stack.db, {
        email,
        password: PASSWORD,
        displayName: "Test user",
      });
      await seedTenantMembership(stack.db, { userId: id, tenantId, roles });
      return { id, tenantId, roles };
    },
    /** The link of the single mail that was sent; the text part carries it unencoded. */
    mailedLink(to: string) {
      expect(sent.map((mail) => mail.to)).toEqual([to]);
      const link = new URL(sent[0]?.text?.match(/https?:\/\/[^\s\]]*\?token=[^\s\]]*/)?.[0] ?? "");
      const token = link.searchParams.get("token");
      if (!token) throw new Error("no token in mail link");
      return { page: `${link.origin}${link.pathname}`, token };
    },
    async loginOptions() {
      const res = await stack.http.raw("POST", "/api/query", {
        type: AuthQueries.loginOptions,
        payload: {},
      });
      expect(res.status).toBe(200);
      return res.json();
    },
  };
}

describe("passwordReset, emailVerification and accountLockout configured", () => {
  const { auth, login, mailedLink, seedUser } = useMailStack(
    {
      passwordReset,
      emailVerification: {
        hmacSecret: randomBytes(32).toString("base64"),
        tokenTtlMinutes: 60,
        mode: "off",
        appUrl: `${APP_URL}/verify-email`,
      },
      accountLockout: { maxFailedAttempts: MAX_ATTEMPTS, lockoutDurationMinutes: 1 },
    },
    {
      passwordReset: passwordResetRoutes,
      emailVerification: {
        requestHandler: AuthHandlers.requestEmailVerification,
        confirmHandler: AuthHandlers.verifyEmail,
      },
      loginErrorStatusMap: {
        [AuthErrors.invalidCredentials]: 401,
        [AuthErrors.noMembership]: 403,
        [AuthErrors.accountLocked]: 423,
      },
    },
  );

  test("reset roundtrip: request → mail → reset → login with the new password", async () => {
    const email = "alice@example.com";
    await seedUser(email);
    expect((await auth("request-password-reset", { email })).status).toBe(200);

    const { page, token } = mailedLink(email);
    expect(page).toBe(passwordReset.appUrl);
    const reset = await auth("reset-password", { token, newPassword: NEW_PASSWORD });
    expect(reset.status).toBe(200);
    expect((await login(email, NEW_PASSWORD)).status).toBe(200);
  });

  test("an invalid reset token is refused", async () => {
    const res = await auth("reset-password", {
      token: "tampered.totally.fake",
      newPassword: "should-not-stick-1234",
    });
    expect(await outcomeOf(res)).toBe(`422 ${AuthErrors.invalidResetToken}`);
  });

  test("a verification request sends the verification mail", async () => {
    const email = "bob@example.com";
    await seedUser(email);
    expect((await auth("request-email-verification", { email })).status).toBe(200);
    expect(mailedLink(email).page).toBe(`${APP_URL}/verify-email`);
  });

  // accountLockout has no routes of its own, only the login shows that the option arrived.
  test("too many wrong passwords lock the account, even for the right one", async () => {
    const email = "lockout@example.com";
    await seedUser(email);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      expect((await login(email, `wrong-${attempt}`)).status).toBe(401);
    }
    expect(await outcomeOf(await login(email))).toBe(`423 ${AuthErrors.accountLocked}`);
  });
});

describe("only passwordReset configured", () => {
  const { auth, mailedLink, seedUser } = useMailStack(
    { passwordReset },
    { passwordReset: passwordResetRoutes },
  );

  test("the reset flow works, the verify route does not exist and sends nothing", async () => {
    const email = "alice@example.com";
    await seedUser(email);
    expect((await auth("request-password-reset", { email })).status).toBe(200);
    expect((await auth("request-email-verification", { email })).status).toBe(404);
    mailedLink(email);
  });
});

describe("auth.mail convention", () => {
  // Two secrets: the tokens must be signed with the one from auth.mail.
  const mailSecret = randomBytes(32).toString("base64");
  const callSiteSecret = randomBytes(32).toString("base64");
  const mailAuth = resolveAuthMail<RunProdAppAuthOptions>(
    {
      admin: {
        email: "admin@example.com",
        password: "pw-long-enough",
        displayName: "Admin",
        memberships: [],
      },
      mail: {
        baseUrl: APP_URL,
        hmacSecret: mailSecret,
        paths: {
          resetPassword: (locale) => (locale === "de" ? "/de/reset-password" : "/reset-password"),
        },
      },
    },
    callSiteSecret,
    { SMTP_HOST: "localhost" },
  );
  const { auth, loginOptions, mailedLink, seedUser } = useMailStack(
    buildComposeAuthOptions(mailAuth),
    {
      passwordReset: passwordResetRoutes,
      accountUnlock: {
        requestHandler: AuthHandlers.requestAccountUnlock,
        confirmHandler: AuthHandlers.confirmAccountUnlock,
      },
    },
  );

  async function requestLink(path: string, email: string, headers?: Record<string, string>) {
    await seedUser(email);
    expect((await auth(path, { email }, headers)).status).toBe(200);
    return mailedLink(email);
  }

  test("X-Locale de leads to the localized page, its token is signed by auth.mail", async () => {
    const { page, token } = await requestLink("request-password-reset", "greta@example.com", {
      [LOCALE_HEADER_NAME]: "de",
    });
    expect(page).toBe(`${APP_URL}/de/reset-password`);
    expect(verifyToken(token, TokenPurpose.passwordReset, mailSecret).ok).toBe(true);
    expect(verifyToken(token, TokenPurpose.passwordReset, callSiteSecret).ok).toBe(false);

    const reset = await auth("reset-password", { token, newPassword: NEW_PASSWORD });
    expect(reset.status).toBe(200);
  });

  test("without X-Locale the reset link leads to the default page", async () => {
    const { page } = await requestLink("request-password-reset", "henry@example.com");
    expect(page).toBe(`${APP_URL}/reset-password`);
  });

  test("the unlock mail works without an accountUnlock block", async () => {
    const { page, token } = await requestLink("request-account-unlock", "ida@example.com");
    expect(page).toBe(`${APP_URL}/unlock-account`);
    expect((await auth("confirm-account-unlock", { token })).status).toBe(200);
  });

  test("login-options reports both flows as available", async () => {
    expect(await loginOptions()).toMatchObject({
      data: { passwordReset: true, accountUnlock: true },
    });
  });

  test("a token signed with the call-site secret is rejected", async () => {
    const { id } = await seedUser("ivy@example.com");
    const { token } = signToken(id, TokenPurpose.passwordReset, 15, callSiteSecret);
    const res = await auth("reset-password", { token, newPassword: "should-not-stick-1234" });
    expect(await outcomeOf(res)).toBe(`422 ${AuthErrors.invalidResetToken}`);
  });
});

describe("no authOptions, auth-mfa mounted as app feature", () => {
  // The reset routes mount without their handlers: that is the bug condition.
  const { auth, login, loginOptions, seedUser, sent, stack } = useMailStack(
    undefined,
    {
      passwordReset: passwordResetRoutes,
      mfaVerifyHandler: AuthMfaHandlers.verify,
      switchTenantMfaGateHandler: AuthHandlers.switchTenantMfaGate,
    },
    () => {
      configureEntityFieldEncryption(createTestEnvelopeCipher());
      return [
        createAuthMfaFeature({
          setupTokenSecret: "test-mfa-setup-secret-at-least-32-bytes-long!!",
          challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
          issuer: "Kumiko Test",
        }),
      ];
    },
  );
  beforeAll(() => unsafeCreateEntityTable(stack.db, userSessionEntity));

  // The request route hides handler failures, so a missing handler shows as "200 and no mail".
  test("a reset request for a real user answers 200 but sends no mail", async () => {
    const email = "noop@example.com";
    await seedUser(email);
    expect((await auth("request-password-reset", { email })).status).toBe(200);
    expect(sent).toEqual([]);
  });

  test("login-options reports no optional flow", async () => {
    expect(await loginOptions()).toMatchObject({
      data: { passwordReset: false, accountUnlock: false },
    });
  });

  async function setPolicy({ tenantId }: SessionUser, value: string) {
    expectSuccess(
      await stack.dispatcher.write(
        "config:write:set",
        { key: mfaRequiredConfigHandle.name, value },
        createSystemUser(tenantId),
      ),
    );
  }

  async function enroll(user: SessionUser) {
    const { setupToken, otpauthUri } = await stack.http.writeOk<{
      setupToken: string;
      otpauthUri: string;
    }>(AuthMfaHandlers.enableStart, { accountLabel: "test" }, user);
    const secret = base32Decode(new URL(otpauthUri).searchParams.get("secret") ?? "");
    const code = currentTotpCode(secret);
    await stack.http.writeOk(AuthMfaHandlers.enableConfirm, { setupToken, code }, user);
    return secret;
  }

  async function loginBody(email: string) {
    const res = await login(email);
    expect(res.status).toBe(200);
    return res.json();
  }

  const SESSION = {
    isSuccess: true,
    token: expect.any(String),
    user: expect.objectContaining({ id: expect.any(String) }),
  };
  const CHALLENGE = { isSuccess: true, mfaRequired: true, challengeToken: expect.any(String) };
  const SETUP_REQUIRED = {
    isSuccess: true,
    mfaSetupRequired: true,
    preauthSetupToken: expect.any(String),
  };

  test("an enrolled user gets a challenge and a session after /auth/mfa/verify", async () => {
    const user = await seedUser("alice@example.com");
    const secret = await enroll(user);
    const challenge = await loginBody("alice@example.com");
    expect(challenge).toEqual(CHALLENGE);

    const verified = await auth("mfa/verify", {
      challengeToken: challenge.challengeToken,
      code: currentTotpCode(secret),
    });
    expect(verified.status).toBe(200);
    expect(await verified.json()).toMatchObject({
      isSuccess: true,
      token: expect.any(String),
      user: { id: user.id },
    });
  });

  test("without a policy a user who is not enrolled gets a session", async () => {
    await seedUser("bob@example.com");
    expect(await loginBody("bob@example.com")).toEqual(SESSION);
  });

  test.each([
    ["optional", "User", SESSION],
    ["admins", "User", SESSION],
    ["admins", "Admin", SETUP_REQUIRED],
    ["all", "User", SETUP_REQUIRED],
  ])("policy %s, role %s, not enrolled", async (policy, role, expected) => {
    const email = `${policy}-${role}@example.com`.toLowerCase();
    await setPolicy(await seedUser(email, [role]), policy);
    expect(await loginBody(email)).toEqual(expected);
  });

  test("policy all still gives an enrolled user a challenge", async () => {
    const user = await seedUser("erin@example.com");
    await enroll(user);
    await setPolicy(user, "all");
    expect(await loginBody("erin@example.com")).toEqual(CHALLENGE);
  });
});
