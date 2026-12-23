// Integration test for the cap-billing-demo sample app. Doubles as the
// "Try it" story from the README in code form: everything the README
// explains step by step is run here through the real dispatcher
// and proves itself.
//
// The test is DELIBERATELY also documentation — anyone looking at the sample
// should see here how the platform wires cap-based billing in
// real operation.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  SubscriptionEventTypes,
  SubscriptionFoundationHandlers,
  type SubscriptionProviderPlugin,
  SubscriptionStatuses,
  subscriptionsProjectionTable,
} from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { capCounterEntity } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  type ConfigResolver,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { clearInbox, getInbox } from "@cosmicdrift/kumiko-bundled-features/mail-transport-inmemory";
import {
  createSecretsContext,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { createEntityExecutor, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  type MutableMasterKeyProvider,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { NEWSLETTER_SEND_QN, NEWSLETTER_TIER_CONFIG_KEY } from "../feature";
import { APP_FEATURES } from "../run-config";

// =============================================================================
// Setup — full stack with the demo's run-config
// =============================================================================

let stack: TestStack;
let db: DbConnection;
let resolver: ConfigResolver;
let providerRef: MutableMasterKeyProvider;

const testEncryptionKey = randomBytes(32).toString("base64");
const PRO_PRICE_ID = "price_pro";

// The demo mounts no real provider; process-event admits a `created` event only for a ledgered
// checkout whose price the provider plugin maps to the event's tier.
function webhookProvidersFeature() {
  return defineFeature("test-webhook-providers", (r) => {
    r.requires({ features: ["billing-foundation"] });
    const plugin: SubscriptionProviderPlugin = {
      verifyAndParseWebhook: async () => {
        throw new Error("webhook verification is not exercised in this test");
      },
      priceToTier: { [PRO_PRICE_ID]: "pro" },
    };
    r.applyExtension({ name: "subscriptionProvider", entity: "stripe", ...plugin });
    r.applyExtension({ name: "subscriptionProvider", entity: "mollie", ...plugin });
  });
}

const { table: capCounterTable } = createEntityExecutor(capCounterEntity);

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(testEncryptionKey);
  resolver = createConfigResolver({ cipher: encryption });

  const initialKp = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  providerRef = createMutableMasterKeyProvider(initialKp);

  // setupTestStack needs config + tenant in addition to the APP_FEATURES
  // list, because composeFeatures normally adds them
  // automatically in the runDevApp path — here we do it manually.
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      ...APP_FEATURES,
      webhookProvidersFeature(),
    ],
    masterKeyProvider: providerRef,
    extraContext: ({ db, registry }) => ({
      configResolver: resolver,
      configEncryption: encryption,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      secrets: createSecretsContext({ db, masterKeyProvider: providerRef, registry }),
    }),
  });
  db = stack.db;

  // read_subscriptions wird von setupTestStack automatisch gepusht
  // (r.projection mit `table`-Property → auto-push).
  await unsafePushTables(db, { configValuesTable, tenant_secrets: tenantSecretsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(db, [
    capCounterTable,
    eventsTable,
    configValuesTable,
    subscriptionsProjectionTable,
  ]);
});

// =============================================================================
// Test-Helpers
// =============================================================================

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

async function setTier(admin: ReturnType<typeof adminFor>, tier: "free" | "pro") {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: NEWSLETTER_TIER_CONFIG_KEY, value: tier },
    admin,
  );
}

/** Demo bootstrap: an admin with an empty inbox whose tenant picks the in-memory mail
 *  plugin (in production this happens once during onboarding). Without `tier` the tenant
 *  has no config key and no subscription. */
async function mailTenant(tenantNumber: number, tier?: "free" | "pro") {
  const admin = adminFor(tenantNumber);
  clearInbox(admin.tenantId);
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "mail-foundation:config:provider", value: "inmemory" },
    admin,
  );
  if (tier) await setTier(admin, tier);
  return admin;
}

/** Sends newsletter #first up to and including #last. */
async function sendNewsletters(admin: ReturnType<typeof adminFor>, first: number, last: number) {
  for (let i = first; i <= last; i++) {
    await stack.http.writeOk(
      NEWSLETTER_SEND_QN,
      { to: `recipient-${i}@x.de`, subject: `Newsletter #${i}`, html: `<p>Hello #${i}</p>` },
      admin,
    );
  }
}

async function expectBlockedByCap(admin: ReturnType<typeof adminFor>) {
  const error = await stack.http.writeErr(
    NEWSLETTER_SEND_QN,
    { to: "blocked@x.de", subject: "Blocked", html: "<p>n/a</p>" },
    admin,
  );
  expect(error.code).toBe("cap_exceeded");
  expect(error.httpStatus).toBe(429);
}

function inboxOf(admin: ReturnType<typeof adminFor>) {
  return getInbox(admin.tenantId);
}

function capWarningsOf(admin: ReturnType<typeof adminFor>) {
  return inboxOf(admin).filter((m) => m.subject.startsWith("[Cap Warning]"));
}

// =============================================================================
// Demo-Story
// =============================================================================

describe("cap-billing-demo: free tenant (limit=10)", () => {
  test("sends 10 newsletters under the cap → all emails land in the inbox", async () => {
    const free = await mailTenant(2001, "free");

    await sendNewsletters(free, 1, 10);

    expect(inboxOf(free)).toHaveLength(10);
    expect(inboxOf(free)[0]?.subject).toBe("Newsletter #1");
    // No cap warning reaches the inbox while below the soft limit.
    expect(capWarningsOf(free)).toHaveLength(0);
  });

  test("11th newsletter (= soft-hit @110%) delivers a cap-warning email to the admin", async () => {
    const free = await mailTenant(2002, "free");

    // 11th send: pre-call counter=10 < soft@11 → no soft hit yet.
    await sendNewsletters(free, 1, 11);
    expect(capWarningsOf(free)).toHaveLength(0);

    // 12th send: counter=11 ≥ soft@11. The notifier fires once (crossed=true) and sets the
    // soft-warned flag; the newsletter is still sent.
    await sendNewsletters(free, 12, 12);
    const warnings = capWarningsOf(free);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.subject).toMatch(/newsletters-per-month.*11.*10/);

    // 12 newsletters + 1 warning = 13 mails in total.
    expect(inboxOf(free)).toHaveLength(13);
  });

  test("13th newsletter would reach counter=12 → CapExceededError, NOT sent", async () => {
    const free = await mailTenant(2003, "free");
    // pre-fill 12 (= hard-threshold @120%)
    await sendNewsletters(free, 1, 12);
    const mailsBefore = inboxOf(free).length;
    const warningsBefore = capWarningsOf(free).length;

    await expectBlockedByCap(free);

    // Neither a new newsletter nor a new warning (the notifier ignores the hard hit).
    expect(inboxOf(free)).toHaveLength(mailsBefore);
    expect(capWarningsOf(free)).toHaveLength(warningsBefore);
  });
});

describe("cap-billing-demo: pro tenant (limit=100)", () => {
  test("12 sends on pro → completely fine, no soft-hit (12 < soft@110)", async () => {
    const pro = await mailTenant(2101, "pro");

    await sendNewsletters(pro, 1, 12);

    expect(inboxOf(pro)).toHaveLength(12);
    expect(capWarningsOf(pro)).toHaveLength(0);
  });
});

describe("cap-billing-demo: tenant-isolation", () => {
  test("free tenant hitting the hard cap does NOT block the pro tenant", async () => {
    const free = await mailTenant(2201, "free");
    const pro = await mailTenant(2202, "pro");

    await sendNewsletters(free, 1, 12);
    await expectBlockedByCap(free);
    await sendNewsletters(pro, 1, 1);

    expect(inboxOf(pro)).toHaveLength(1);
  });
});

// =============================================================================
// Tier switch mid-period (= the actual value prop of tier-engine)
// =============================================================================
//
// This is exactly what a Stripe webhook triggers later: a
// tenant is on free, hits the soft cap (11 mails), upgrades to pro,
// can keep sending immediately — the counter state is preserved (same
// period, same aggregate id) but the limit is resolved anew.

describe("cap-billing-demo: tier-Wechsel innerhalb derselben Period", () => {
  test("free→pro upgrade: counter remains, new cap takes effect immediately", async () => {
    const tenant = await mailTenant(2301, "free");

    // The 12th send fires the soft-hit warning (counter pre-call=11 ≥ soft@11).
    await sendNewsletters(tenant, 1, 12);
    expect(capWarningsOf(tenant)).toHaveLength(1);

    // *** Tier-Wechsel ***
    await setTier(tenant, "pro");

    // counter=12 < pro-soft@110 → NO new warning on the next send.
    await sendNewsletters(tenant, 13, 13);
    expect(capWarningsOf(tenant)).toHaveLength(1);

    // Drift pin: 13 newsletters + 1 warning = 14 mails. The tier switch did NOT
    // reset the period.
    expect(inboxOf(tenant)).toHaveLength(14);
  });

  test("pro→free downgrade via config: existing counter can immediately trigger a hard-hit", async () => {
    const tenant = await mailTenant(2302, "pro");
    await sendNewsletters(tenant, 1, 15);
    expect(inboxOf(tenant)).toHaveLength(15);

    // *** Downgrade zu free ***
    await setTier(tenant, "free");

    // counter=15 ≥ free.hard=12: the counter is untouched, so the tenant is
    // blocked IMMEDIATELY on the next send.
    await expectBlockedByCap(tenant);
    expect(inboxOf(tenant)).toHaveLength(15);
  });
});

// =============================================================================
// Subscription-driven tier (live webhook story)
//
// Phase 5.4: cap-billing-demo extended with billing-foundation as the
// primary tier source. A provider webhook (Stripe/Mollie) delivers a
// SubscriptionEvent; the foundation persists the subscription row;
// the newsletter resolver reads the row when resolving the cap → real live
// path without a setTier config write.
//
// Tests call processEvent directly (= what the Hono webhook route does
// after plugin.verifyAndParseWebhook anyway). Stripe/Mollie-specific
// sig verify + lazy fetch are covered in the plugin unit
// tests.
// =============================================================================

async function processSubscriptionEvent(
  admin: ReturnType<typeof adminFor>,
  payload: {
    providerEventId: string;
    providerName: string;
    type: (typeof SubscriptionEventTypes)[keyof typeof SubscriptionEventTypes];
    status: (typeof SubscriptionStatuses)[keyof typeof SubscriptionStatuses];
    tier: string;
    providerCustomerId?: string;
    providerSubscriptionId?: string;
  },
) {
  const providerSubscriptionId = payload.providerSubscriptionId ?? `sub_${payload.providerEventId}`;
  const providerCheckoutId = `cs_${payload.providerName}_${providerSubscriptionId}`;
  if (payload.type === SubscriptionEventTypes.created) {
    await stack.http.writeOk(
      SubscriptionFoundationHandlers.recordCheckoutOpened,
      {
        providerName: payload.providerName,
        providerCheckoutId,
        priceId: PRO_PRICE_ID,
        mode: "subscription",
      },
      admin,
    );
  }
  return stack.http.writeOk(
    SubscriptionFoundationHandlers.processEvent,
    {
      providerEventId: payload.providerEventId,
      ...(payload.type === SubscriptionEventTypes.created && { providerCheckoutId }),
      providerName: payload.providerName,
      type: payload.type,
      providerCustomerId: payload.providerCustomerId ?? `cus_${payload.providerEventId}`,
      providerSubscriptionId,
      status: payload.status,
      tier: payload.tier,
      currentPeriodEndIso: "2026-12-31T00:00:00Z",
    },
    admin,
  );
}

function proCreated(
  providerEventId: string,
  providerName: string,
  ids: { providerCustomerId?: string; providerSubscriptionId?: string } = {},
) {
  return {
    providerEventId,
    providerName,
    type: SubscriptionEventTypes.created,
    status: SubscriptionStatuses.active,
    tier: "pro",
    ...ids,
  };
}

function stripeCanceled(providerEventId: string, providerSubscriptionId: string) {
  return {
    providerEventId,
    providerName: "stripe",
    type: SubscriptionEventTypes.canceled,
    status: SubscriptionStatuses.canceled,
    tier: "free",
    providerSubscriptionId,
  };
}

describe("cap-billing-demo: subscription-driven tier (live-Webhook-Story)", () => {
  test("Provider-Webhook (Stripe-style) → subscription created → tier=pro greift sofort", async () => {
    // Kein setTier: Resolver default ist free (limit=10).
    const tenant = await mailTenant(2401);
    await sendNewsletters(tenant, 1, 11);

    await processSubscriptionEvent(tenant, proCreated("evt_stripe_2401", "stripe"));

    // Drift pin: had the resolver kept reading config, the tenant would still be
    // free and the 12th send would have fired the soft-hit warning.
    await sendNewsletters(tenant, 12, 12);
    expect(capWarningsOf(tenant)).toHaveLength(0);
    expect(inboxOf(tenant)).toHaveLength(12);
  });

  test("Provider-Webhook → subscription canceled → tier-fallback to free → cap blocks", async () => {
    const tenant = await mailTenant(2402);
    await processSubscriptionEvent(
      tenant,
      proCreated("evt_stripe_2402_create", "stripe", { providerSubscriptionId: "sub_2402" }),
    );
    await sendNewsletters(tenant, 1, 15);
    expect(inboxOf(tenant)).toHaveLength(15);

    await processSubscriptionEvent(tenant, stripeCanceled("evt_stripe_2402_cancel", "sub_2402"));

    // canceled → fallback auf config (kein key) → default free; counter=15 ≥ hard@12.
    await expectBlockedByCap(tenant);
    expect(inboxOf(tenant)).toHaveLength(15);
  });

  test("Webhook replay: second event with the same providerEventId → no duplicate audit row, no second tier update", async () => {
    const tenant = await mailTenant(2403);
    const event = proCreated("evt_stripe_2403", "stripe");
    await processSubscriptionEvent(tenant, event);

    // Replay (Stripe retried wegen Netzwerk-glitch).
    const replayResult = (await processSubscriptionEvent(tenant, event)) as {
      duplicate?: boolean;
    };

    // Drift pin: without `duplicate: true` there is a second audit row + idempotency bug.
    expect(replayResult.duplicate).toBe(true);
  });

  test("Override-Semantik: subscription-row trumpft config — canceled-sub + config=pro → free", async () => {
    // Drift pin: if resolveTier took the config fallback as soon as the
    // subscription is not active, the tenant would get through despite a canceled sub
    // with config="pro" — that would be a billing loophole.
    const tenant = await mailTenant(2405, "pro");
    await processSubscriptionEvent(
      tenant,
      proCreated("evt_2405_create", "stripe", { providerSubscriptionId: "sub_2405" }),
    );
    await processSubscriptionEvent(tenant, stripeCanceled("evt_2405_cancel", "sub_2405"));

    // 12 sends are ok on free, the 13th blocks because the subscription beats
    // config="pro".
    await sendNewsletters(tenant, 1, 12);
    await expectBlockedByCap(tenant);
  });

  test("Multi-provider: second event from a DIFFERENT provider overwrites the subscription row (Disney+ switch)", async () => {
    const tenant = await mailTenant(2404);

    // Erst Stripe, dann Switch zu Mollie (anderer Provider, neue customerId).
    await processSubscriptionEvent(
      tenant,
      proCreated("evt_stripe_2404", "stripe", {
        providerCustomerId: "cus_stripe_2404",
        providerSubscriptionId: "sub_stripe_2404",
      }),
    );
    await processSubscriptionEvent(
      tenant,
      proCreated("evt_mollie_2404", "mollie", {
        providerCustomerId: "cst_mollie_2404",
        providerSubscriptionId: "sub_mollie_2404",
      }),
    );

    // Die aktuelle subscription-row sagt pro (egal welcher Provider): kein soft-hit.
    await sendNewsletters(tenant, 1, 15);
    expect(capWarningsOf(tenant)).toHaveLength(0);
    expect(inboxOf(tenant)).toHaveLength(15);
  });
});
