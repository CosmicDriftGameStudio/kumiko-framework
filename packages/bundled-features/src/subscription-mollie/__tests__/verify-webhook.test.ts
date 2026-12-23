// Unit tests for verifyAndParseMollieWebhook — Mollie's classic
// webhook pattern (lazy fetch, without signature verification). The Mollie
// client is injected as a minimal mock shape (`MollieClientShape`); plugin
// behavior is decoupled from the concrete Mollie SDK.

import { describe, expect, mock, spyOn, test } from "bun:test";
import {
  SubscriptionEventTypes,
  SubscriptionStatuses,
} from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { ClientError, ResponseValidationError } from "mollie-api-typescript/models/errors";
import {
  extractMollieId,
  type MollieClientShape,
  mapMollieEventType,
  mapMollieStatus,
  verifyAndParseMollieWebhook,
} from "../verify-webhook.ts";

// =============================================================================
// Test-helpers
// =============================================================================

function buildMockSubscription(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "sub_test_001",
    customerId: "cst_test_001",
    status: "active",
    nextPaymentDate: "2026-06-15",
    startDate: "2026-05-15",
    metadata: { tenantId: "tenant-test", priceId: "plan_pro" },
    ...overrides,
    // biome-ignore lint/suspicious/noExplicitAny: minimal mock — only 4 fields are used
  } as any;
}

function buildMockPayment(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "tr_test_001",
    customerId: "cst_test_001",
    subscriptionId: "sub_test_001",
    sequenceType: "first",
    status: "paid",
    ...overrides,
    // biome-ignore lint/suspicious/noExplicitAny: minimal mock
  } as any;
}

function buildClient(
  overrides: {
    paymentResolve?: ReturnType<typeof buildMockPayment>;
    paymentReject?: Error;
    subResolve?: ReturnType<typeof buildMockSubscription>;
    subReject?: Error;
    /** Existing subscriptions returned by `customerSubscriptions.list` (for
     * mandate-setup idempotency tests). */
    listResolve?: ReturnType<typeof buildMockSubscription>[];
    listReject?: Error;
    /** What `customerSubscriptions.create` returns. Default: a newly
     * created subscription with metadata from the payment. */
    createResolve?: ReturnType<typeof buildMockSubscription>;
  } = {},
): MollieClientShape {
  return {
    payments: {
      get: mock(async () => {
        if (overrides.paymentReject) throw overrides.paymentReject;
        return overrides.paymentResolve ?? buildMockPayment();
      }),
    },
    customerSubscriptions: {
      get: mock(async () => {
        if (overrides.subReject) throw overrides.subReject;
        return overrides.subResolve ?? buildMockSubscription();
      }),
      list: mock(async () => {
        if (overrides.listReject) throw overrides.listReject;
        return overrides.listResolve ?? [];
      }),
      create: mock(
        async () => overrides.createResolve ?? buildMockSubscription({ id: "sub_just_created" }),
      ),
    },
  };
}

const TEST_PRICE_CONFIG = {
  plan_pro: {
    amountValue: "9.99",
    amountCurrency: "EUR",
    interval: "1 month",
    description: "Pro-Abo monatlich",
  },
};

const PRO_METADATA = { tenantId: "tenant-test", priceId: "plan_pro" };

const firstPaymentWithoutSub = (overrides: Partial<Record<string, unknown>> = {}) =>
  buildMockPayment({
    subscriptionId: null,
    sequenceType: "first",
    status: "paid",
    metadata: PRO_METADATA,
    ...overrides,
  });

const recurringPayment = (status: string) =>
  buildMockPayment({ sequenceType: "recurring", status });

const notFound = (path: string) =>
  new ClientError("not found", {
    request: new Request(`https://api.mollie.com/v2/${path}`),
    response: new Response(null, { status: 404 }),
    body: "",
  });

const verify = (client: MollieClientShape) =>
  verifyAndParseMollieWebhook(client, {
    priceToTier: { plan_pro: "pro" },
    priceToConfig: TEST_PRICE_CONFIG,
  });

const JSON_HEADERS = { "content-type": "application/json" };

describe("extractMollieId", () => {
  test.each<[string, string, Record<string, string>, string | null]>([
    [
      "form-urlencoded body",
      "id=tr_xxx",
      { "content-type": "application/x-www-form-urlencoded" },
      "tr_xxx",
    ],
    ["default content-type is form-urlencoded (Mollie-classic)", "id=sub_yyy", {}, "sub_yyy"],
    ["JSON body with content-type", '{"id":"tr_zzz"}', JSON_HEADERS, "tr_zzz"],
    ["malformed JSON → null instead of throwing", "not json", JSON_HEADERS, null],
    ["body without id → null", "foo=bar", {}, null],
  ])("%s", (_name, body, headers, id) => {
    expect(extractMollieId(body, headers)).toBe(id);
  });
});

describe("verifyAndParseMollieWebhook — payment-event happy path", () => {
  test("tr_xxx → fetch payment + subscription → SubscriptionEvent.created (first-payment paid)", async () => {
    const event = await verify(buildClient())("id=tr_test_001", {});
    expect(event).toMatchObject({
      providerName: "mollie",
      providerEventId: "tr_test_001",
      type: SubscriptionEventTypes.created,
      tenantId: "tenant-test",
      tier: "pro",
      providerSubscriptionId: "sub_test_001",
      providerCustomerId: "cst_test_001",
      status: SubscriptionStatuses.active,
    });
  });

  test("first payment carries its id as providerCheckoutId; recurring payments carry none", async () => {
    const first = await verify(buildClient())("id=tr_test_001", {});
    expect(first).toMatchObject({ providerCheckoutId: "tr_test_001" });
    const client = buildClient({ paymentResolve: recurringPayment("paid") });
    const recurring = await verify(client)("id=tr_renewal_001", {});
    expect(recurring).not.toHaveProperty("providerCheckoutId");
  });

  test.each([
    ["paid", "tr_renewal_001", SubscriptionEventTypes.invoicePaid],
    ["failed", "tr_failed_001", SubscriptionEventTypes.invoicePaymentFailed],
  ])("recurring-payment %s → invoice event", async (status, id, type) => {
    const client = buildClient({ paymentResolve: recurringPayment(status) });
    const event = await verify(client)(`id=${id}`, {});
    expect(event?.type).toBe(type);
  });

  test("subscription canceled → canceled, regardless of payment status", async () => {
    const client = buildClient({ subResolve: buildMockSubscription({ status: "canceled" }) });
    const event = await verify(client)("id=tr_test_001", {});
    expect(event?.type).toBe(SubscriptionEventTypes.canceled);
    expect(event?.status).toBe(SubscriptionStatuses.canceled);
  });
});

describe("verifyAndParseMollieWebhook — mandate-setup-flow (= first-payment-paid without an existing sub)", () => {
  const newSub = (id: string) => buildMockSubscription({ id, metadata: PRO_METADATA });
  const mandateClient = (
    listResolve: ReturnType<typeof buildMockSubscription>[],
    createResolve?: ReturnType<typeof buildMockSubscription>,
  ) => buildClient({ paymentResolve: firstPaymentWithoutSub(), listResolve, createResolve });

  test("first-payment paid, subscriptionId=null → list is empty → ensureSubscription creates new sub → Created event with the new sub-id", async () => {
    const client = mandateClient([], newSub("sub_just_created"));

    const event = await verify(client)("id=tr_first_paid_001", {});

    expect(event).not.toBeNull();
    expect(event?.type).toBe(SubscriptionEventTypes.created);
    expect(event?.providerSubscriptionId).toBe("sub_just_created");
    expect(client.customerSubscriptions.create).toHaveBeenCalledTimes(1);
    expect(client.customerSubscriptions.create).toHaveBeenCalledWith("cst_test_001", {
      amount: { currency: "EUR", value: "9.99" },
      interval: "1 month",
      description: "Pro-Abo monatlich",
      metadata: PRO_METADATA,
    });
  });

  test("the created subscription's event carries the first payment as providerCheckoutId", async () => {
    const client = mandateClient([], newSub("sub_just_created"));
    const event = await verify(client)("id=tr_first_paid_001", {});
    expect(event).toMatchObject({ providerCheckoutId: "tr_test_001" });
  });

  test("Replay (Mollie sends webhook again) → list finds existing active sub for priceId → no second create", async () => {
    const client = mandateClient([newSub("sub_already_there")]);

    const event = await verify(client)("id=tr_first_paid_replay", {});

    expect(event?.providerSubscriptionId).toBe("sub_already_there");
    expect(client.customerSubscriptions.create).not.toHaveBeenCalled();
  });

  test("List has sub for a DIFFERENT priceId (plan change) → still create for new priceId", async () => {
    const otherPlanSub = buildMockSubscription({
      id: "sub_basic_old",
      metadata: { tenantId: "tenant-test", priceId: "plan_basic" },
    });
    const client = mandateClient([otherPlanSub], newSub("sub_pro_new"));

    const event = await verify(client)("id=tr_upgrade", {});

    expect(event?.providerSubscriptionId).toBe("sub_pro_new");
    expect(client.customerSubscriptions.create).toHaveBeenCalledTimes(1);
  });
});

describe("verifyAndParseMollieWebhook — error + ignore paths", () => {
  test("body without id → throws", async () => {
    await expect(verify(buildClient())("not-an-id-form", {})).rejects.toThrow(/no `id` field/);
  });

  test.each<[string, string, Parameters<typeof buildClient>[0]]>([
    ["unknown ID form (no tr_/sub_ prefix)", "unknown_xyz", {}],
    [
      "Mollie-API rejects the payment fetch with 404 (garbage id, foundation 200 ignored)",
      "tr_garbage",
      { paymentReject: notFound("payments/tr_garbage") },
    ],
    [
      "subscription fetch of an existing subscriptionId: 404",
      "tr_test_001",
      {
        paymentResolve: buildMockPayment({ subscriptionId: "sub_x" }),
        subReject: notFound("customers/cst_test_001/subscriptions/sub_x"),
      },
    ],
    [
      "payment without subscriptionId AND not first-payment-paid (one-shot, not our domain)",
      "tr_oneshot",
      { paymentResolve: buildMockPayment({ subscriptionId: null, sequenceType: "oneoff" }) },
    ],
    [
      "first-payment-paid WITHOUT payment.metadata (no tenantId/priceId)",
      "tr_no_metadata",
      { paymentResolve: firstPaymentWithoutSub({ metadata: null }) },
    ],
    [
      "first-payment-paid with unknown priceId (priceToConfig drift)",
      "tr_unknown_price",
      {
        paymentResolve: firstPaymentWithoutSub({
          metadata: { tenantId: "tenant-test", priceId: "plan_unknown" },
        }),
      },
    ],
    [
      "subscription without metadata.tenantId",
      "tr_no_tenant",
      { subResolve: buildMockSubscription({ metadata: { priceId: "plan_pro" } }) },
    ],
    [
      "priceId not in mapping",
      "tr_test_001",
      {
        subResolve: buildMockSubscription({
          metadata: { tenantId: "t", priceId: "plan_unknown" },
        }),
      },
    ],
    // Direct sub_ events are unsupported: they arrive indirectly via tr_ payment events.
    ["sub_xxx-direct-event", "sub_direct_evt", {}],
  ])("%s → null", async (_name, id, overrides) => {
    expect(await verify(buildClient(overrides))(`id=${id}`, {})).toBeNull();
  });

  test.each<[string, string, Parameters<typeof buildClient>[0]]>([
    // Mollie must redeliver.
    ["payment fetch", "tr_garbage", { paymentReject: new Error("socket hang up") }],
    [
      "subscription fetch of an existing subscriptionId",
      "tr_test_001",
      {
        paymentResolve: buildMockPayment({ subscriptionId: "sub_x" }),
        subReject: new Error("socket hang up"),
      },
    ],
  ])("non-404 failure of the %s is rethrown", async (_name, id, overrides) => {
    await expect(verify(buildClient(overrides))(`id=${id}`, {})).rejects.toThrow("socket hang up");
  });

  test("mandate setup: a Mollie response failing schema validation is logged with ids and rethrown", async () => {
    const client = buildClient({
      paymentResolve: firstPaymentWithoutSub({ id: "tr_drift" }),
      listReject: new ResponseValidationError("response validation failed", {
        request: new Request("https://api.mollie.com/v2/customers/cst_test_001/subscriptions"),
        response: new Response(null, { status: 200 }),
        body: "",
        cause: new Error("missing _links"),
        rawValue: {},
        rawMessage: "missing _links",
      }),
    });
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(verify(client)("id=tr_drift", {})).rejects.toBeInstanceOf(
        ResponseValidationError,
      );
      expect(error).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(error.mock.calls[0])).toContain("cst_test_001");
    } finally {
      error.mockRestore();
    }
  });

  test("first-payment-paid for a price without interval → null, no Mollie subscription", async () => {
    const client = buildClient({
      paymentResolve: buildMockPayment({
        subscriptionId: null,
        sequenceType: "first",
        status: "paid",
        metadata: { tenantId: "tenant-test", priceId: "topup_10" },
      }),
    });
    const verifyNoInterval = verifyAndParseMollieWebhook(client, {
      priceToTier: { topup_10: "pro" },
      priceToConfig: {
        topup_10: { amountValue: "10.00", amountCurrency: "EUR", description: "Top-up" },
      },
    });
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await verifyNoInterval("id=tr_topup", {})).toBeNull();
      expect(client.customerSubscriptions.create).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  test("subscription without nextPaymentDate AND without startDate → throws (Mollie API drift)", async () => {
    const client = buildClient({
      subResolve: buildMockSubscription({ nextPaymentDate: null, startDate: null }),
    });
    await expect(verify(client)("id=tr_no_dates", {})).rejects.toThrow(
      /has neither nextPaymentDate nor startDate/,
    );
  });

  test("malformed nextPaymentDate → throws (Mollie-API-Drift)", async () => {
    const client = buildClient({
      subResolve: buildMockSubscription({ nextPaymentDate: "garbage-date" }),
    });
    // Temporal.Instant.from throws RangeError on malformed input.
    await expect(verify(client)("id=tr_bad_date", {})).rejects.toThrow();
  });
});

describe("verifyAndParseMollieWebhook — no ambient Temporal global", () => {
  test("computes currentPeriodEnd without relying on globalThis.Temporal", async () => {
    const client = buildClient();
    const savedGlobal = (globalThis as { Temporal?: unknown }).Temporal;
    delete (globalThis as { Temporal?: unknown }).Temporal;
    try {
      const event = await verify(client)("id=tr_test_001", {});
      expect(event?.currentPeriodEnd).toBe("2026-06-15T00:00:00Z");
    } finally {
      if (savedGlobal === undefined) delete (globalThis as { Temporal?: unknown }).Temporal;
      else (globalThis as { Temporal?: unknown }).Temporal = savedGlobal;
    }
  });
});

// =============================================================================
// Mapping-helpers
// =============================================================================

describe("mapMollieStatus — Mollie-status → normalized", () => {
  // Casts because Mollie status is a typed enum while the API delivers plain strings.
  test.each([
    ["active", SubscriptionStatuses.active],
    ["canceled", SubscriptionStatuses.canceled],
    // completed = all `times` charges are done, so like canceled
    ["completed", SubscriptionStatuses.canceled],
    // grace period on mandate failure
    ["suspended", SubscriptionStatuses.pastDue],
    // mandate not yet confirmed
    ["pending", SubscriptionStatuses.incomplete],
  ])("%s → %s", (mollieStatus, normalized) => {
    expect(mapMollieStatus(mollieStatus as never)).toBe(normalized);
  });
});

describe("mapMollieEventType — heuristik", () => {
  test.each([
    ["canceled", SubscriptionEventTypes.canceled],
    // e.g. metadata change via API
    ["active", SubscriptionEventTypes.updated],
    // nothing decided yet
    ["pending", null],
  ])("%s sub without payment context → %s", (status, type) => {
    expect(mapMollieEventType(buildMockSubscription({ status }), null)).toBe(type);
  });
});
