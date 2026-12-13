// Signup marketing consent: the checkbox travels with the signup token, and only the confirmed
// address records the proof event and the notification opt-ins.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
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
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import type { AuthEmailPasswordOptions } from "../feature-options.ts";
import { storePendingSignupConsent } from "../signup-consent.ts";
import { AuthHandlers } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const APP_ACTIVATION_URL = "https://app.example.com/signup/complete";
const PROMO_TYPE = "consent-probe:notify:news";
const CONSENT_EVENT_TYPE = "auth-email-password:event:signup-marketing-consent-given";
const PASSWORD = "fresh-secure-pw-1234";

registerMailTranslations("de", localeDeBundle);

const probeFeature = defineFeature("consent-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({ name: "news", requiresOptIn: true, unsubscribe: true });
});

const emailTransport = createInMemoryTransport();

async function bootStack(signupConsent: AuthEmailPasswordOptions["signupConsent"]) {
  const stack = await setupTestStack({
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
        signup: { tokenTtlMinutes: 60, appUrl: APP_ACTIVATION_URL },
        ...(signupConsent !== undefined && { signupConsent }),
      }),
      probeFeature,
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver(),
    }),
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      signup: {
        requestHandler: AuthHandlers.signupRequest,
        confirmHandler: AuthHandlers.signupConfirm,
      },
    },
    trustedProxyHops: 1,
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  await seedAuthMailTemplates(stack);
  return stack;
}

function extractTokenFromMail(text: string): string {
  const match = text.match(/[?&]token=([^&"'<\s\]]+)/);
  if (!match?.[1]) throw new Error(`No token in mail text: ${text.slice(0, 200)}`);
  return decodeURIComponent(match[1]);
}

type SignupBody = { readonly marketingConsent?: unknown; readonly source?: unknown };

type SignUpHooks = {
  readonly headers?: Record<string, string>;
  readonly beforeConfirm?: (token: string) => Promise<void>;
};

async function signUp(
  stack: TestStack,
  email: string,
  body: SignupBody = {},
  hooks: SignUpHooks = {},
) {
  emailTransport.sent.length = 0;
  const res = await stack.http.raw(
    "POST",
    "/api/auth/signup-request",
    { email, ...body },
    { "x-forwarded-for": email, ...hooks.headers },
  );
  expect(res.status).toBe(200);
  const sent = emailTransport.sent[0];
  if (!sent) throw new Error("no activation mail");
  const token = extractTokenFromMail(sent.text ?? "");
  await hooks.beforeConfirm?.(token);
  const confirm = await stack.http.raw("POST", "/api/auth/signup-confirm", {
    token,
    password: PASSWORD,
  });
  expect(confirm.status).toBe(200);
  const { user } = (await confirm.json()) as { user: { id: string; tenantId: string } };
  return { mail: sent, user };
}

async function consentEvents(stack: TestStack) {
  const events = await selectMany(stack.db, eventsTable, {});
  return events.filter((event) => event["type"] === CONSENT_EVENT_TYPE);
}

async function optedInTypes(stack: TestStack, userId: string): Promise<string[]> {
  const rows = await selectMany(stack.db, notificationPreferencesTable, { userId });
  return rows
    .filter((row) => row["enabled"] === true && row["channel"] === "email")
    .map((row) => String(row["notificationType"]));
}

describe("signup consent enabled", () => {
  let stack: TestStack;
  beforeAll(async () => {
    stack = await bootStack({ notificationTypes: [PROMO_TYPE] });
  });
  afterAll(async () => {
    await stack.cleanup();
  });
  beforeEach(async () => {
    await resetTestTables(stack.db, [
      userTable,
      tenantMembershipsTable,
      tenantTable,
      eventsTable,
      notificationPreferencesTable,
    ]);
    await stack.redis.flushNamespace();
  });

  test("ticked: the confirm records the proof and opts the user in; the mail names the consent", async () => {
    const { mail, user } = await signUp(stack, "consent-yes@example.com", {
      marketingConsent: true,
      source: "app",
    });

    expect(mail.text).toContain("You agreed to receive tips and offers by email");
    const [event] = await consentEvents(stack);
    expect(event?.["payload"]).toMatchObject({
      userId: user.id,
      tenantId: user.tenantId,
      source: "app",
      labelKey: "auth.signup.marketingConsent",
      notificationTypes: [PROMO_TYPE],
    });
    expect((event?.["payload"] as Record<string, unknown> | undefined)?.["locale"]).toEqual(
      expect.any(String),
    );
    expect(event?.["tenantId"]).toBe(user.tenantId);
    expect(event?.["createdBy"]).toBe(user.id);
    // The confirm route is public, so the framework stamps the channel itself.
    expect(event?.["metadata"]).toMatchObject({ channel: "ui" });
    expect(await optedInTypes(stack, user.id)).toEqual([PROMO_TYPE]);
  });

  test("the proof locale is the language the visitor sent, not the mail language", async () => {
    // "pl" has no mail translations, so the mail falls back; the proof must still say "pl".
    await signUp(
      stack,
      "consent-locale@example.com",
      { marketingConsent: true, source: "web" },
      { headers: { "x-locale": "pl" } },
    );
    const [event] = await consentEvents(stack);
    expect(event?.["payload"]).toMatchObject({ locale: "pl" });
  });

  test("the proof follows the state frozen at request time, not the current config", async () => {
    const { user } = await signUp(
      stack,
      "consent-frozen@example.com",
      { marketingConsent: true, source: "web" },
      {
        beforeConfirm: async (token) => {
          // Stand-in for the app changing its consent option between request and confirm.
          await storePendingSignupConsent(stack.redis.redis, {
            token,
            consent: {
              source: "web",
              labelKey: "old.signup.consentText",
              notificationTypes: [PROMO_TYPE, "dropped:notify:gone"],
              locale: "en",
            },
            ttlSeconds: 600,
          });
        },
      },
    );
    const [event] = await consentEvents(stack);
    expect(event?.["payload"]).toMatchObject({
      labelKey: "old.signup.consentText",
      notificationTypes: [PROMO_TYPE],
    });
    expect(await optedInTypes(stack, user.id)).toEqual([PROMO_TYPE]);
  });

  test("not ticked: nothing recorded, no note in the mail", async () => {
    const { mail, user } = await signUp(stack, "consent-no@example.com", {
      marketingConsent: false,
      source: "web",
    });

    expect(mail.text).not.toContain("tips and offers");
    expect(await consentEvents(stack)).toHaveLength(0);
    expect(await optedInTypes(stack, user.id)).toEqual([]);
  });

  test("ticked without a source: not recorded", async () => {
    const { user } = await signUp(stack, "consent-nosource@example.com", {
      marketingConsent: true,
    });

    expect(await consentEvents(stack)).toHaveLength(0);
    expect(await optedInTypes(stack, user.id)).toEqual([]);
  });

  test("ticked but the link is never confirmed: nothing recorded", async () => {
    emailTransport.sent.length = 0;
    await stack.http.raw(
      "POST",
      "/api/auth/signup-request",
      { email: "consent-unconfirmed@example.com", marketingConsent: true, source: "web" },
      { "x-forwarded-for": "consent-unconfirmed@example.com" },
    );

    expect(await consentEvents(stack)).toHaveLength(0);
    expect(await selectMany(stack.db, notificationPreferencesTable, {})).toHaveLength(0);
  });
});

describe("signup consent not configured", () => {
  let stack: TestStack;
  beforeAll(async () => {
    stack = await bootStack(undefined);
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test("a ticked box in the payload is ignored", async () => {
    const { mail, user } = await signUp(stack, "consent-ignored@example.com", {
      marketingConsent: true,
      source: "web",
    });

    expect(mail.text).not.toContain("tips and offers");
    expect(await consentEvents(stack)).toHaveLength(0);
    expect(await optedInTypes(stack, user.id)).toEqual([]);
  });
});

describe("signup consent with its own checkbox text", () => {
  let stack: TestStack;
  beforeAll(async () => {
    stack = await bootStack({
      notificationTypes: [PROMO_TYPE],
      labelKey: "shop.signup.promoConsent",
    });
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test("the status query offers it and the proof stores exactly that key", async () => {
    const status = await stack.http.raw("POST", "/api/query", {
      type: "auth-email-password:query:signup-registration-status",
      payload: {},
    });
    const body = await status.text();
    expect(JSON.parse(body).data, body).toMatchObject({
      marketingConsent: { labelKey: "shop.signup.promoConsent" },
    });

    await signUp(stack, "consent-label@example.com", { marketingConsent: true, source: "web" });
    const [event] = await consentEvents(stack);
    expect(event?.["payload"]).toMatchObject({ labelKey: "shop.signup.promoConsent" });
  });
});
