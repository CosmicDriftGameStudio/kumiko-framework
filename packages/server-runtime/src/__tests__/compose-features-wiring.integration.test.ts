// Wrapper-specific integration test for composeFeatures and auth-routes wiring.
// Unlike password-reset.integration.ts, which instantiates the feature directly,
// this exercises the exact bootstrap path produced by runProdApp / runDevApp:
//
//   composeFeatures([], { includeBundled: true, authOptions: {...} })
//     → setupTestStack(features=..., authConfig=...)
//     → POST /api/auth/request-password-reset
//
// This catches the failure where composeFeatures.authOptions is not passed to
// createAuthEmailPasswordFeature: routes still mount, but the request-password-reset
// and reset-password handlers are missing, so dispatch cannot resolve the
// QualifiedName and production returns 5xx. The white-box test in
// compose-features.test.ts only checks Object.keys(writeHandlers); this test
// exercises the complete HTTP round trip and cannot miss the dispatch error.
//
// No mocking: setupTestStack starts real DB and Redis services. Reset and
// verification send mail through delivery (ctx.notify → channel-email), while
// the in-memory transport captures the real message without a mock API.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  AuthErrors,
  AuthHandlers,
  AuthQueries,
  hashPassword,
  signToken,
  TokenPurpose,
  verifyToken,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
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
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { tenantMembershipsTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/testing";
import { UserHandlers, userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { LOCALE_HEADER_NAME } from "@cosmicdrift/kumiko-framework/api";
import { SYSTEM_TENANT_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  buildComposeAuthOptions,
  type ComposeFeaturesOptions,
  composeFeatures,
} from "../compose-features.ts";
import type { RunProdAppAuthOptions } from "../run-prod-app.ts";
import { resolveAuthMail } from "../run-prod-app-boot-context.ts";

// resolveMailLocale only recognizes locales with a registered mail bundle;
// an empty bundle is enough to make "de" negotiable here.
registerMailTranslations("de", {});

const RESET_HMAC = randomBytes(32).toString("base64");
const VERIFY_HMAC = randomBytes(32).toString("base64");
const APP_RESET_URL = "https://app.example.com/reset-password";
const APP_VERIFY_URL = "https://app.example.com/verify-email";
const TEST_TENANT_ID: TenantId = "00000000-0000-4000-8000-000000000001" as TenantId;
const systemAdmin = TestUsers.systemAdmin;

// Pulls the magic-link out of the mail's text part, where the URL appears
// verbatim (the HTML part entity-encodes "=" inside the href).
function tokenUrlFromMailText(text: string): URL {
  const match = text.match(/https?:\/\/[^\s\]]*\?token=[^\s\]]*/);
  if (!match) throw new Error("no magic-link url in mail text");
  return new URL(match[0]);
}

type AuthRoutes = Omit<
  NonNullable<Parameters<typeof setupTestStack>[0]["authConfig"]>,
  "membershipQuery" | "loginHandler"
>;
type Booted = {
  stack: TestStack;
  emailTransport: ReturnType<typeof createInMemoryTransport>;
};

const passwordResetRoutes = {
  requestHandler: AuthHandlers.requestPasswordReset,
  confirmHandler: AuthHandlers.resetPassword,
};

// Matches runProdApp/runDevApp: composeFeatures is the single source of the feature list.
// delivery and channel-email are app features because the mails go through ctx.notify.
async function bootMailStack(
  authOptions: ComposeFeaturesOptions["authOptions"],
  authRoutes: AuthRoutes,
): Promise<Booted> {
  const emailTransport = createInMemoryTransport();
  const features = composeFeatures(
    [
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
    ],
    { includeBundled: true, ...(authOptions && { authOptions }) },
  );

  const stack = await setupTestStack({
    features,
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver(),
    }),
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      ...authRoutes,
    },
  });

  await seedNotificationTemplates(stack.db, stack.registry);

  return { stack, emailTransport };
}

function bootStack(kind: "with-both" | "with-reset-only" | "without-auth-options") {
  const passwordReset = { hmacSecret: RESET_HMAC, tokenTtlMinutes: 15, appUrl: APP_RESET_URL };
  const emailVerification = {
    hmacSecret: VERIFY_HMAC,
    tokenTtlMinutes: 60,
    mode: "off" as const,
    appUrl: APP_VERIFY_URL,
  };
  const withBoth = kind === "with-both";
  const authOptions =
    kind === "without-auth-options"
      ? undefined
      : { passwordReset, ...(withBoth && { emailVerification }) };
  // Reset routes mount for every kind: routes without their handlers are the bug condition.
  return bootMailStack(authOptions, {
    passwordReset: passwordResetRoutes,
    ...(withBoth && {
      emailVerification: {
        requestHandler: AuthHandlers.requestEmailVerification,
        confirmHandler: AuthHandlers.verifyEmail,
      },
    }),
  });
}

// Boots via resolveAuthMail's `auth.mail` convenience with its own hmacSecret,
// distinct from the resolveAuthMail call-site secret.
function bootMailConventionStack(mailHmacSecret: string, callSiteSecret: string) {
  const mailAuth = resolveAuthMail<RunProdAppAuthOptions>(
    {
      admin: {
        email: "admin@example.com",
        password: "pw-long-enough",
        displayName: "Admin",
        memberships: [],
      },
      mail: {
        baseUrl: "https://app.example.com",
        hmacSecret: mailHmacSecret,
        paths: {
          resetPassword: (locale) => (locale === "de" ? "/de/reset-password" : "/reset-password"),
        },
      },
    },
    callSiteSecret,
    { SMTP_HOST: "localhost" },
  );
  return bootMailStack(buildComposeAuthOptions(mailAuth), {
    passwordReset: passwordResetRoutes,
    accountUnlock: {
      requestHandler: AuthHandlers.requestAccountUnlock,
      confirmHandler: AuthHandlers.confirmAccountUnlock,
    },
  });
}

// Registers the suite hooks and returns accessors for the booted stack.
function useMailStack(boot: () => Promise<Booted>) {
  let booted: Booted;

  beforeAll(async () => {
    booted = await boot();
  });

  afterAll(async () => {
    await booted.stack.cleanup();
  });

  beforeEach(async () => {
    await resetTestTables(booted.stack.db, [userTable, tenantMembershipsTable, eventsTable]);
    booted.emailTransport.sent.length = 0;
  });

  const post = (path: string, body: object, headers?: Record<string, string>) =>
    booted.stack.http.raw("POST", path, body, headers);

  return {
    get stack() {
      return booted.stack;
    },
    get sent() {
      return booted.emailTransport.sent;
    },
    post,
    firstMail() {
      const mail = booted.emailTransport.sent[0];
      if (!mail) throw new Error("no email sent");
      return mail;
    },
    loginOptions: () => post("/api/query", { type: AuthQueries.loginOptions, payload: {} }),
  };
}

async function seedUser(
  stack: TestStack,
  opts: { email: string; password: string },
): Promise<{ id: string }> {
  const hash = await hashPassword(opts.password);
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    {
      email: opts.email,
      passwordHash: hash,
      displayName: opts.email.split("@")[0] ?? "user",
    },
    systemAdmin,
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TEST_TENANT_ID,
    roles: ["User"],
  });
  return { id: created.id };
}

describe("composeFeatures wiring — passwordReset", () => {
  const suite = useMailStack(() => bootStack("with-both"));

  test("full reset roundtrip: request → email → reset → login with new password", async () => {
    await seedUser(suite.stack, { email: "alice@example.com", password: "old-password-1234" });

    const requestRes = await suite.post("/api/auth/request-password-reset", {
      email: "alice@example.com",
    });
    expect(requestRes.status).toBe(200);
    expect(suite.sent).toHaveLength(1);
    const sent = suite.firstMail();
    expect(sent.to).toBe("alice@example.com");

    // Takes the token from the mail URL as a user would (URL-to-handler round trip).
    const resetUrl = tokenUrlFromMailText(sent.text ?? "");
    expect(`${resetUrl.origin}${resetUrl.pathname}`).toBe(APP_RESET_URL);
    const token = resetUrl.searchParams.get("token");
    expect(token).toBeTruthy();
    if (!token) return;

    const resetRes = await suite.post("/api/auth/reset-password", {
      token,
      newPassword: "brand-new-pw-9876",
    });
    expect(resetRes.status).toBe(200);

    // Login with the new password proves the user-visible result, not just a changed hash.
    const loginRes = await suite.post("/api/auth/login", {
      email: "alice@example.com",
      password: "brand-new-pw-9876",
    });
    expect(loginRes.status).toBe(200);
  });

  test("invalid token via wrapper-routes → 422 invalid_reset_token", async () => {
    await seedUser(suite.stack, { email: "carol@example.com", password: "keep-me-1234" });

    const res = await suite.post("/api/auth/reset-password", {
      token: "tampered.totally.fake",
      newPassword: "should-not-stick-1234",
    });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error?: { details?: { reason?: string } } };
    expect(body.error?.details?.reason).toBe(AuthErrors.invalidResetToken);
  });
});

describe("composeFeatures wiring — emailVerification", () => {
  const suite = useMailStack(() => bootStack("with-both"));

  // The failure case is forwarding passwordReset but not emailVerification.
  test("emailVerification authOption durchgereicht → request handler dispatched", async () => {
    await seedUser(suite.stack, { email: "bob@example.com", password: "any-pw-1234" });

    const res = await suite.post("/api/auth/request-email-verification", {
      email: "bob@example.com",
    });
    expect(res.status).toBe(200);
    expect(suite.sent).toHaveLength(1);
    const sent = suite.firstMail();
    expect(sent.to).toBe("bob@example.com");
    const verifyUrl = tokenUrlFromMailText(sent.text ?? "");
    expect(`${verifyUrl.origin}${verifyUrl.pathname}`).toBe(APP_VERIFY_URL);
    expect(verifyUrl.searchParams.get("token")).toBeTruthy();
  });
});

// The options must stay independent: enabling one flow must not lose its handlers or mail.
describe("composeFeatures wiring — asymmetric activation", () => {
  const suite = useMailStack(() => bootStack("with-reset-only"));

  test("only passwordReset configured → reset flow live, verify flow fail-closed", async () => {
    await seedUser(suite.stack, { email: "alice@example.com", password: "any-pw-1234" });

    const resetRes = await suite.post("/api/auth/request-password-reset", {
      email: "alice@example.com",
    });
    expect(resetRes.status).toBe(200);
    expect(suite.sent).toHaveLength(1);

    // No verification routes are mounted here, hence 404 (not the enumeration-safe 200)
    // and no second mail.
    const verifyRes = await suite.post("/api/auth/request-email-verification", {
      email: "alice@example.com",
    });
    expect(verifyRes.status).toBe(404);
    expect(suite.sent).toHaveLength(1);
  });
});

describe("composeFeatures wiring — accountLockout", () => {
  // Has no dedicated routes, so only login behaviour proves that the option reached
  // createLoginHandler; runDevApp once did not accept it at all.
  const MAX_ATTEMPTS = 2;

  const stack = setupTestStackForSuite(() => {
    const features = composeFeatures([], {
      includeBundled: true,
      authOptions: {
        accountLockout: { maxFailedAttempts: MAX_ATTEMPTS, lockoutDurationMinutes: 1 },
      },
    });

    return {
      features,
      extraContext: { configResolver: createConfigResolver() },
      authConfig: {
        membershipQuery: "tenant:query:memberships",
        loginHandler: AuthHandlers.login,
        loginErrorStatusMap: {
          [AuthErrors.invalidCredentials]: 401,
          [AuthErrors.noMembership]: 403,
          [AuthErrors.accountLocked]: 423,
        },
      },
    };
  });

  afterEach(async () => {
    await resetTestTables(stack.db, [userTable, tenantMembershipsTable, eventsTable]);
    await stack.redis.flushNamespace();
  });

  test("MAX_ATTEMPTS wrong passwords via the wrapper path lock the account (423)", async () => {
    await seedUser(stack, { email: "lockout@example.com", password: "right-pw-1234" });

    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const res = await stack.http.raw("POST", "/api/auth/login", {
        email: "lockout@example.com",
        password: `wrong-${i}`,
      });
      expect(res.status).toBe(401);
    }

    // Correct password no longer helps once locked — proves the option
    // actually reached createLoginHandler's accountLockout param, not just
    // the type.
    const lockedRes = await stack.http.raw("POST", "/api/auth/login", {
      email: "lockout@example.com",
      password: "right-pw-1234",
    });
    expect(lockedRes.status).toBe(423);
    const body = (await lockedRes.json()) as { error?: { details?: { reason?: string } } };
    expect(body.error?.details?.reason).toBe(AuthErrors.accountLocked);
  });
});

// The request route is enumeration-safe (always 200, swallows handler failures, see
// registerTokenRequestRoute), so a missing handler only shows as "200 + 0 mails".
describe("composeFeatures wiring — fail-closed without authOptions", () => {
  const suite = useMailStack(() => bootStack("without-auth-options"));

  test("authOptions missing → POST returns enumeration-safe 200, BUT NO emails (the actual bug proof)", async () => {
    // The user exists, so the missing mail cannot come from the enumeration-safe lookup.
    await seedUser(suite.stack, { email: "noop@example.com", password: "any-pw-1234" });

    const res = await suite.post("/api/auth/request-password-reset", {
      email: "noop@example.com",
    });

    expect(res.status).toBe(200);
    expect(suite.sent).toHaveLength(0);
  });

  test("login-options reports no optional flow without auth options", async () => {
    const res = await suite.loginOptions();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      data: { passwordReset: false, accountUnlock: false },
    });
  });
});

describe("composeFeatures wiring — auth.mail convenience locale + secret", () => {
  // Deliberately different secrets: a live reset roundtrip must validate against
  // mailHmacSecret, not callSiteSecret.
  const mailHmacSecret = randomBytes(32).toString("base64");
  const callSiteSecret = randomBytes(32).toString("base64");
  const suite = useMailStack(() => bootMailConventionStack(mailHmacSecret, callSiteSecret));

  // Seeds the user, triggers the request route and returns the link from the mail.
  async function requestLink(path: string, email: string, headers?: Record<string, string>) {
    await seedUser(suite.stack, { email, password: "old-password-1234" });
    const res = await suite.post(`/api/auth/${path}`, { email }, headers);
    expect(res.status).toBe(200);
    return tokenUrlFromMailText(suite.firstMail().text ?? "");
  }

  test("X-Locale: de → reset link carries the localized path and its token is accepted", async () => {
    const url = await requestLink("request-password-reset", "greta@example.com", {
      [LOCALE_HEADER_NAME]: "de",
    });
    expect(url.pathname).toBe("/de/reset-password");
    const token = url.searchParams.get("token");
    if (!token) throw new Error("no token in mail link");
    expect(verifyToken(token, TokenPurpose.passwordReset, mailHmacSecret).ok).toBe(true);
    expect(verifyToken(token, TokenPurpose.passwordReset, callSiteSecret).ok).toBe(false);

    const confirmRes = await suite.post("/api/auth/reset-password", {
      token,
      newPassword: "brand-new-pw-9876",
    });
    expect(confirmRes.status).toBe(200);
  });

  test("auth.mail without an accountUnlock block still mails an unlock link to /unlock-account", async () => {
    const url = await requestLink("request-account-unlock", "ida@example.com");
    expect(url.origin).toBe("https://app.example.com");
    expect(url.pathname).toBe("/unlock-account");
    const token = url.searchParams.get("token");
    if (!token) throw new Error("no token in mail link");
    const confirmRes = await suite.post("/api/auth/confirm-account-unlock", { token });
    expect(confirmRes.status).toBe(200);
  });

  test("login-options reports both flows as available", async () => {
    const res = await suite.loginOptions();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { passwordReset: true, accountUnlock: true } });
  });

  test("no X-Locale → reset link falls back to the default path", async () => {
    const url = await requestLink("request-password-reset", "henry@example.com");
    expect(url.pathname).toBe("/reset-password");
  });

  test("a token signed with the resolveAuthMail call-site secret is rejected", async () => {
    const seeded = await seedUser(suite.stack, {
      email: "ivy@example.com",
      password: "old-password-1234",
    });
    const { token } = signToken(seeded.id, TokenPurpose.passwordReset, 15, callSiteSecret);

    const res = await suite.post("/api/auth/reset-password", {
      token,
      newPassword: "should-not-stick-1234",
    });
    expect(res.status).toBe(422);
  });
});
