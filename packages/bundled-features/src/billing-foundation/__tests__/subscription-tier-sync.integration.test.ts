// Integration test for createSubscriptionTierSync(). No stubbed dispatchSystemWrite
// anymore — the sync reads and writes through the real dispatcher via the
// extraRoute's dispatchSystemQuery/dispatchSystemWrite, exercised with real HTTP.
//
// `createWebhookRoute()` has a fixed path (SUBSCRIPTION_WEBHOOK_PATH), so
// the two onSyncError modes ("log" vs "fail-webhook") each need their own
// stack — you can't mount the same path twice on one Hono app.
//
// The forced sync failure is a REAL one: a stack that never mounts
// tier-engine, so `TierEngineQueries.list` resolves to no handler and
// dispatchSystemQuery throws — exactly what a consumer forgetting to mount
// tier-engine would hit in production.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import type { TierMap } from "../../tier-engine/compose-app.ts";
import { tierAssignmentEntity } from "../../tier-engine/entity.ts";
import { createTierEngineFeature } from "../../tier-engine/feature.ts";
import {
  TierAssignmentSources,
  TierEngineHandlers,
  TierEngineQueries,
} from "../../tier-engine/web/constants.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import { createSubscriptionTierSync } from "../subscription-tier-sync.ts";
import type {
  ProviderSubscriptionSnapshot,
  SubscriptionEvent,
  SubscriptionProviderPlugin,
} from "../types.ts";
import {
  SubscriptionEventTypes,
  SubscriptionFoundationHandlers,
  SubscriptionStatuses,
} from "../web/constants.ts";
import {
  ledgerWriteAs,
  openSubscriptionCheckout,
  priceIdForTier,
} from "./ledgered-subscription.ts";

type TestTier = "free" | "pro" | "enterprise";
const isTierName = (v: string): v is TestTier => v === "free" || v === "pro" || v === "enterprise";
const TEST_TIER_MAP: TierMap<{ readonly maxItems: number }> = {
  free: { features: [], caps: { maxItems: 1 } },
  pro: { features: [], caps: { maxItems: 100 } },
  enterprise: { features: [], caps: { maxItems: 1000 } },
};

const PRICE_TO_TIER: Readonly<Record<string, string>> = {
  price_free: "free",
  price_pro: "pro",
  price_enterprise: "enterprise",
};

function mockProviderFeature(
  retrieveSubscription?: SubscriptionProviderPlugin["retrieveSubscription"],
) {
  return defineFeature("test-mock-tier-sync-provider", (r) => {
    r.requires({ features: ["billing-foundation"] });
    const plugin: SubscriptionProviderPlugin = {
      verifyAndParseWebhook: async (rawBody) => JSON.parse(rawBody) as SubscriptionEvent,
      priceToTier: PRICE_TO_TIER,
      ...(retrieveSubscription !== undefined && { retrieveSubscription }),
    };
    r.applyExtension({ name: "subscriptionProvider", entity: "mock", ...plugin });
  });
}

const sharedBaseFeatures = () => [
  ...tenantLifecycleFeatures(),
  createBillingFoundationFeature(),
  mockProviderFeature(),
];

async function bootStack(
  features: ReturnType<typeof sharedBaseFeatures>,
  extraRoutes: NonNullable<Parameters<typeof setupTestStack>[0]["extraRoutes"]>,
  options: Omit<Parameters<typeof setupTestStack>[0], "features" | "extraRoutes"> = {},
): Promise<TestStack> {
  const stack = await setupTestStack({ features, extraRoutes, ...options });
  await unsafeCreateEntityTable(stack.db, tierAssignmentEntity);
  configurePiiSubjectKms(new InMemoryKmsAdapter());
  return stack;
}

function buildEvent(
  tenantId: string,
  providerEventId: string,
  overrides: Partial<SubscriptionEvent> = {},
): SubscriptionEvent {
  return {
    providerEventId,
    providerName: "mock",
    type: SubscriptionEventTypes.created,
    tenantId,
    providerCustomerId: `cus_${providerEventId}`,
    providerSubscriptionId: `sub_${providerEventId}`,
    status: SubscriptionStatuses.active,
    tier: "pro",
    currentPeriodEnd: "2026-06-01T00:00:00Z",
    ...overrides,
  };
}

async function postWebhook(stack: TestStack, path: string, event: SubscriptionEvent) {
  const providerCheckoutId =
    event.type === SubscriptionEventTypes.created
      ? await openSubscriptionCheckout(ledgerWriteAs(stack, event.tenantId), {
          providerName: event.providerName,
          providerSubscriptionId: event.providerSubscriptionId,
          priceId: priceIdForTier(PRICE_TO_TIER, event.tier),
        })
      : undefined;
  return stack.app.request(path.replace(":providerName", "mock"), {
    method: "POST",
    body: JSON.stringify({
      ...event,
      ...(providerCheckoutId !== undefined && { providerCheckoutId }),
    }),
  });
}

const tierSyncOptions = { isTierName, defaultTier: "free" } as const;

const withTierEngine = () => [
  ...sharedBaseFeatures(),
  createTierEngineFeature({ defaultTier: "free", tierMap: TEST_TIER_MAP }),
];

async function bootTierSync(
  features: ReturnType<typeof sharedBaseFeatures>,
  onSyncError?: "fail-webhook",
) {
  const sync = createSubscriptionTierSync<TestTier>({
    ...tierSyncOptions,
    ...(onSyncError !== undefined && { onSyncError }),
  });
  const route = sync.createWebhookRoute();
  return { stack: await bootStack(features, [route]), path: route.path };
}

function systemAdminOf(tenantNumber: number) {
  const tenantId = testTenantId(tenantNumber);
  return createTestUser({ id: tenantNumber, tenantId, roles: ["SystemAdmin"] });
}

async function assignmentRows(stack: TestStack, tenantNumber: number) {
  const listed = await stack.http.queryOk(TierEngineQueries.list, {}, systemAdminOf(tenantNumber));
  return (listed as { rows: Array<Record<string, unknown>> }).rows;
}

function canceledEvent(tenantId: string, eventId: string, subscriptionId: string, tier: string) {
  return buildEvent(tenantId, eventId, {
    type: SubscriptionEventTypes.canceled,
    status: SubscriptionStatuses.canceled,
    tier,
    providerSubscriptionId: subscriptionId,
  });
}

// =============================================================================
// onSyncError — tier-engine deliberately NOT mounted, so the sync's
// dispatchSystemQuery(TierEngineQueries.list) throws a real NotFoundError.
// =============================================================================

describe("createSubscriptionTierSync onSyncError", () => {
  let logging: Awaited<ReturnType<typeof bootTierSync>>;
  let failing: Awaited<ReturnType<typeof bootTierSync>>;

  beforeAll(async () => {
    logging = await bootTierSync(sharedBaseFeatures());
    failing = await bootTierSync(sharedBaseFeatures(), "fail-webhook");
  });

  afterAll(async () => {
    await logging.stack.cleanup();
    await failing.stack.cleanup();
    resetPiiSubjectKmsForTests();
  });

  test("default ('log'): a tier-sync failure still returns a successful webhook response", async () => {
    const event = buildEvent(testTenantId(9001), "evt_log_1");
    const res = await postWebhook(logging.stack, logging.path, event);
    expect(res.status).toBe(200);
  });

  test("'fail-webhook': a tier-sync failure also fails the webhook response", async () => {
    const event = buildEvent(testTenantId(9002), "evt_fail_1");
    const res = await postWebhook(failing.stack, failing.path, event);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("subscription_webhook_processing_failed");
  });
});

// =============================================================================
// Happy path — tier-engine mounted, tier-sync effect visible through
// TierEngineQueries.list.
// =============================================================================

describe("createSubscriptionTierSync — tier-sync effect", () => {
  let stack: TestStack;
  let webhookPath: string;

  beforeAll(async () => {
    ({ stack, path: webhookPath } = await bootTierSync(withTierEngine()));
  });

  afterAll(async () => {
    await stack.cleanup();
    resetPiiSubjectKmsForTests();
  });

  const post = (event: SubscriptionEvent) => postWebhook(stack, webhookPath, event);

  const ownRows = async (tenantNumber: number) => {
    const rows = await assignmentRows(stack, tenantNumber);
    return rows.filter((row) => row["tenantId"] === testTenantId(tenantNumber));
  };

  const grantProManually = (tenantNumber: number) =>
    stack.http.writeOk(
      TierEngineHandlers.setTenantTier,
      { tenantId: testTenantId(tenantNumber), tier: "pro" },
      systemAdminOf(tenantNumber),
    );

  test("active subscription → tier-assignment created with the subscription's tier", async () => {
    const event = buildEvent(testTenantId(9101), "evt_create_1", { tier: "pro" });
    expect((await post(event)).status).toBe(200);

    const rows = await assignmentRows(stack, 9101);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["tier"]).toBe("pro");
  });

  test("subsequent canceled event → tier-assignment updated to the default tier", async () => {
    const tenantId = testTenantId(9102);
    await post(buildEvent(tenantId, "evt_create_2", { tier: "pro" }));

    const res = await post(canceledEvent(tenantId, "evt_cancel_2", "sub_evt_create_2", "pro"));
    expect(res.status).toBe(200);

    const rows = await assignmentRows(stack, 9102);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["tier"]).toBe("free");
  });

  test("manual grant survives subscription created and canceled webhooks", async () => {
    const tenantId = testTenantId(9103);
    await grantProManually(9103);
    const manualPro = [
      expect.objectContaining({ tier: "pro", source: TierAssignmentSources.manual }),
    ];

    const created = await post(buildEvent(tenantId, "evt_create_3", { tier: "free" }));
    expect(created.status).toBe(200);
    expect(await ownRows(9103)).toEqual(manualPro);

    const canceled = await post(
      canceledEvent(tenantId, "evt_cancel_3", "sub_evt_create_3", "free"),
    );
    expect(canceled.status).toBe(200);
    expect(await ownRows(9103)).toEqual(manualPro);
  });

  test("handing a manual grant back to billing lets the next sync overwrite it", async () => {
    const tenantId = testTenantId(9105);
    await grantProManually(9105);

    await post(buildEvent(tenantId, "evt_create_5", { tier: "enterprise" }));
    expect((await ownRows(9105))[0]).toMatchObject({
      tier: "pro",
      source: TierAssignmentSources.manual,
    });

    await stack.http.writeOk(
      TierEngineHandlers.setTenantTier,
      { tenantId, tier: "pro", source: TierAssignmentSources.billing },
      systemAdminOf(9105),
    );
    await post(
      buildEvent(tenantId, "evt_update_5", {
        type: SubscriptionEventTypes.updated,
        tier: "enterprise",
        providerSubscriptionId: "sub_evt_create_5",
      }),
    );

    expect(await ownRows(9105)).toEqual([
      expect.objectContaining({ tier: "enterprise", source: TierAssignmentSources.billing }),
    ]);
  });

  test("without a manual grant the tier follows the subscription and is marked as billing", async () => {
    const tenantId = testTenantId(9104);
    await post(buildEvent(tenantId, "evt_create_4", { tier: "pro" }));
    expect((await ownRows(9104))[0]).toMatchObject({
      tier: "pro",
      source: TierAssignmentSources.billing,
    });

    await post(canceledEvent(tenantId, "evt_cancel_4", "sub_evt_create_4", "pro"));
    expect(await ownRows(9104)).toEqual([
      expect.objectContaining({ tier: "free", source: TierAssignmentSources.billing }),
    ]);
  });
});

// =============================================================================
// 'fail-webhook' retry — the option exists so a provider retry with the same
// providerEventId re-runs the sync after the primary write already committed.
// The real transient fault: tier-engine is mounted but its table is gone for
// the first delivery and restored before the retry.
// =============================================================================

describe("createSubscriptionTierSync 'fail-webhook' — provider retry", () => {
  let stack: TestStack;
  let webhookPath: string;

  beforeAll(async () => {
    ({ stack, path: webhookPath } = await bootTierSync(withTierEngine(), "fail-webhook"));
  });

  afterAll(async () => {
    await stack.cleanup();
    resetPiiSubjectKmsForTests();
  });

  test("500 on the failed sync, then the same providerEventId retries as duplicate and fixes the tier", async () => {
    const event = buildEvent(testTenantId(9201), "evt_retry_1", { tier: "pro" });

    await asRawClient(stack.db).unsafe("DROP TABLE read_tier_assignments");
    const first = await postWebhook(stack, webhookPath, event);
    expect(first.status).toBe(500);

    await unsafeCreateEntityTable(stack.db, tierAssignmentEntity);
    const retry = await postWebhook(stack, webhookPath, event);
    expect(retry.status).toBe(200);
    expect(((await retry.json()) as { duplicate: boolean }).duplicate).toBe(true);

    const rows = await assignmentRows(stack, 9201);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["tier"]).toBe("pro");
  });
});

// =============================================================================
// createFeature — the tier follows every subscription event, also one that did not
// arrive as a webhook (the drift sync).
// =============================================================================

describe("createSubscriptionTierSync createFeature — drift sync reaches the tier-engine", () => {
  let stack: TestStack;
  let webhookPath: string;
  let driftSnapshot: ProviderSubscriptionSnapshot | null = null;

  beforeAll(async () => {
    const tierSync = createSubscriptionTierSync<TestTier>(tierSyncOptions);
    const route = tierSync.createWebhookRoute();
    webhookPath = route.path;
    stack = await bootStack(
      [
        ...tenantLifecycleFeatures(),
        createBillingFoundationFeature(),
        mockProviderFeature(async () => driftSnapshot),
        createTierEngineFeature({ defaultTier: "free", tierMap: TEST_TIER_MAP }),
        tierSync.createFeature(),
      ],
      [route],
      {
        jobs: {
          consumerLane: "worker",
          queueNamePrefix: testRunQueueNamePrefix("subscription-tier-sync"),
        },
      },
    );
  });

  afterAll(async () => {
    await stack.cleanup();
    resetPiiSubjectKmsForTests();
  });

  test("a cancellation found by sync-subscription moves the tier back to the default", async () => {
    const event = buildEvent(testTenantId(9301), "evt_drift_1", { tier: "pro" });
    const res = await postWebhook(stack, webhookPath, event);
    expect(res.status).toBe(200);
    expect((await assignmentRows(stack, 9301))[0]?.["tier"]).toBe("pro");

    driftSnapshot = {
      providerCustomerId: "cus_evt_drift_1",
      providerSubscriptionId: "sub_evt_drift_1",
      status: SubscriptionStatuses.canceled,
      tier: "pro",
      currentPeriodEnd: "2026-06-01T00:00:00Z",
      cancelAt: null,
    };
    expect(
      await stack.http.writeOk(
        SubscriptionFoundationHandlers.syncSubscription,
        {},
        systemAdminOf(9301),
      ),
    ).toEqual({ synced: true });
    await stack.drainJobs();

    expect((await assignmentRows(stack, 9301))[0]).toMatchObject({
      tier: "free",
      source: TierAssignmentSources.billing,
    });
  });
});
