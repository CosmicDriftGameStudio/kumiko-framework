// Money Sample — Integration Test
// Proves: money fields store correctly, per-tenant currency validation works,
// reference data seeding, custom currencies, assertExistsIn from framework
//
// ┌──────────┬────────────────────────────┬──────────────────────────┐
// │          │ Tenant 1                   │ Tenant 2                 │
// ├──────────┼────────────────────────────┼──────────────────────────┤
// │ Standard │ EUR, USD                   │ USD, GBP, JPY            │
// │ Custom   │ BHD, XYZ                   │ TRY, KRW, BRL            │
// │ Inactive │ —                          │ KRW (isActive: false)    │
// ├──────────┼────────────────────────────┼──────────────────────────┤
// │ Allowed  │ EUR, USD, BHD, XYZ         │ USD, GBP, JPY, TRY, BRL │
// │ Denied   │ GBP, TRY, KRW, ...        │ EUR, BHD, XYZ, KRW, ... │
// └──────────┴────────────────────────────┴──────────────────────────┘
// XYZ is NOT in DEFAULT_CURRENCIES — proves custom currencies work end-to-end

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { seedReferenceData } from "@cosmicdrift/kumiko-framework/db";
import type { SaveContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { currenciesGlobalFeature } from "../feature";

// The executor returns the rehydrated read-form: money is the combined
// { amount, currency }, not the flat amount/amountCurrency columns insertOne leaked.
const asMoney = (v: unknown) => v as { amount: number; currency: string };

let stack: TestStack;

const tenant1Admin = TestUsers.admin;
const tenant2Admin = createTestUser({ id: 2, tenantId: "00000000-0000-4000-8000-000000000002" });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [currenciesGlobalFeature],
    systemHooks: [],
  });

  // Seed global currency table — same as r.referenceData() does at boot
  await seedReferenceData(currenciesGlobalFeature.referenceData, stack.registry, stack.db);

  // --- Assign currencies to tenant 1: EUR, USD (standard) + BHD, XYZ (custom) ---
  for (const currencyCode of ["EUR", "USD", "BHD", "XYZ"]) {
    await stack.http.writeOk<SaveContext>(
      "currencies-global:write:tenant-currency:assign",
      { currencyCode },
      tenant1Admin,
    );
  }

  // --- Assign currencies to tenant 2: USD, GBP, JPY (standard) + TRY, KRW, BRL (custom) ---
  for (const currencyCode of ["USD", "GBP", "JPY", "TRY", "KRW", "BRL"]) {
    await stack.http.writeOk<SaveContext>(
      "currencies-global:write:tenant-currency:assign",
      { currencyCode, isActive: currencyCode !== "KRW" },
      tenant2Admin,
    );
  }
});

afterAll(async () => {
  await stack.cleanup();
});

function createInvoice(
  by: SessionUser,
  title: string,
  amount: number,
  amountCurrency: string,
  extra: Record<string, unknown> = {},
) {
  return stack.http.writeOk<SaveContext>(
    "currencies-global:write:invoice:create",
    { title, amount, amountCurrency, ...extra },
    by,
  );
}

async function expectCurrencyRejected(
  by: SessionUser,
  amountCurrency: string,
  extra: Record<string, unknown> = {},
) {
  const error = await stack.http.writeErr(
    "currencies-global:write:invoice:create",
    { title: "Should fail", amount: 100, amountCurrency, ...extra },
    by,
  );
  expectErrorIncludes(error, "currency_not_allowed");
}

// --- Tenant 1: EUR, USD, BHD, XYZ allowed ---

describe("tenant 1: allowed currencies", () => {
  test("create invoice with EUR (standard) succeeds", async () => {
    const data = await createInvoice(tenant1Admin, "Invoice T1-EUR", 150050, "EUR");
    expect(data.isNew).toBe(true);
    expect(asMoney(data.data["amount"]).amount).toBe(150050);
    expect(asMoney(data.data["amount"]).currency).toBe("EUR");
  });

  test("create invoice with BHD (custom, in DEFAULT_CURRENCIES) succeeds", async () => {
    const data = await createInvoice(tenant1Admin, "Invoice T1-BHD", 25075, "BHD");
    expect(data.isNew).toBe(true);
    expect(asMoney(data.data["amount"]).currency).toBe("BHD");
  });

  test("create invoice with XYZ (NOT in DEFAULT_CURRENCIES) succeeds", async () => {
    const data = await createInvoice(tenant1Admin, "Invoice T1-XYZ", 42, "XYZ");
    expect(data.isNew).toBe(true);
    expect(asMoney(data.data["amount"]).currency).toBe("XYZ");
  });

  test("create invoice with shipping cost in different currency", async () => {
    const data = await createInvoice(tenant1Admin, "Invoice with shipping", 1000, "EUR", {
      shippingCost: 4999,
      shippingCostCurrency: "USD",
    });
    expect(data.isNew).toBe(true);
    expect(asMoney(data.data["amount"]).currency).toBe("EUR");
    expect(asMoney(data.data["shippingCost"]).currency).toBe("USD");
  });
});

// --- Tenant 1: denied currencies ---

describe("tenant 1: denied currencies", () => {
  test.each(["GBP", "TRY"])(
    "create invoice with %s fails (not assigned to tenant 1)",
    async (c) => {
      await expectCurrencyRejected(tenant1Admin, c);
    },
  );
});

// --- Tenant 2: USD, GBP, JPY, TRY, BRL allowed (KRW inactive) ---

describe("tenant 2: allowed currencies", () => {
  test("create invoice with GBP succeeds", async () => {
    const data = await createInvoice(tenant2Admin, "Invoice T2-GBP", 99999, "GBP");
    expect(data.isNew).toBe(true);
    expect(asMoney(data.data["amount"]).currency).toBe("GBP");
  });

  test("create invoice with TRY (custom) succeeds", async () => {
    const data = await createInvoice(tenant2Admin, "Invoice T2-TRY", 50000, "TRY");
    expect(data.isNew).toBe(true);
    expect(asMoney(data.data["amount"]).currency).toBe("TRY");
  });
});

// --- Tenant 2: denied currencies ---

describe("tenant 2: denied currencies", () => {
  test.each<[string, string]>([
    ["EUR", "not assigned to tenant 2"],
    ["KRW", "inactive in tenant 2"],
    ["BHD", "not assigned to tenant 2"],
  ])("create invoice with %s fails (%s)", async (currency) => {
    await expectCurrencyRejected(tenant2Admin, currency);
  });
});

// --- Cross-tenant isolation ---

describe("tenant isolation", () => {
  test("tenant 2 cannot use tenant 1's XYZ (not in DEFAULT_CURRENCIES)", async () => {
    await expectCurrencyRejected(tenant2Admin, "XYZ");
  });
});

// --- Shipping currency validation ---

describe("shipping currency validation", () => {
  test("valid amount + invalid shipping currency fails", async () => {
    await expectCurrencyRejected(tenant1Admin, "EUR", {
      shippingCost: 10,
      shippingCostCurrency: "GBP", // not assigned to tenant 1
    });
  });
});

// --- Detail query ---

describe("invoice detail", () => {
  test("detail returns the correct invoice by id", async () => {
    await createInvoice(tenant1Admin, "Detail-First", 100, "EUR");
    const second = await createInvoice(tenant1Admin, "Detail-Second", 200, "USD");

    const detail = await stack.http.queryOk<Record<string, unknown>>(
      "currencies-global:query:invoice:detail",
      { id: second.id },
      tenant1Admin,
    );
    expect(detail["id"]).toBe(second.id);
    expect(detail["title"]).toBe("Detail-Second");
    expect(detail["amountCurrency"]).toBe("USD");
  });

  test("detail returns null for other tenant's invoice", async () => {
    const created = await createInvoice(tenant1Admin, "Tenant1-Only", 50, "EUR");

    const detail = await stack.http.queryOk<null>(
      "currencies-global:query:invoice:detail",
      { id: created.id },
      tenant2Admin,
    );
    expect(detail).toBeNull();
  });
});
