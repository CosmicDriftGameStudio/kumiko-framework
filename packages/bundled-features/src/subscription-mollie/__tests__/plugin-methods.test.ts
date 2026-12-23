// Unit tests for the Mollie plugin methods (createCheckoutSession only —
// createPortalSession/cancelSubscription are not implemented, see
// plugin-methods.ts). Mollie-SDK calls are mocked via spyOn — we test our
// sequenceType/metadata mapping, NOT Mollie itself.

import { describe, expect, spyOn, test } from "bun:test";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import type { Client } from "mollie-api-typescript";
import { createMollieCheckoutSession, type MolliePriceConfig } from "../plugin-methods.ts";

const PRICE_CONFIG: Readonly<Record<string, MolliePriceConfig>> = {
  plan_pro: {
    amountValue: "9.99",
    amountCurrency: "EUR",
    interval: "1 month",
    description: "Pro Plan",
  },
};

const WEBHOOK_URL = "https://app.example.com/api/subscription/webhook/mollie";
const stubCtx = {} as HandlerContext;

// No `: Client` return-type annotation — the inferred narrow shape keeps
// spyOn(...).mockResolvedValue typed against the mock, not the full SDK.
function buildClient() {
  return {
    customers: {
      create: async () => ({ id: "cus_mock" }),
    },
    payments: {
      create: async () => ({
        id: "tr_mock",
        links: { checkout: { href: "https://www.mollie.com/checkout/mock" } },
      }),
    },
  };
}

const MOCK_URL = "https://www.mollie.com/checkout/mock";
const TOPUP_URL = "https://www.mollie.com/checkout/topup";

const TOPUP_CONFIG: Readonly<Record<string, MolliePriceConfig>> = {
  topup_10: { amountValue: "10.00", amountCurrency: "EUR", description: "Top-up" },
};

const redirects = {
  successUrl: "https://example.com/success",
  cancelUrl: "https://example.com/cancel",
  providerCustomerId: "cus_existing",
};
const proOptions = { ...redirects, priceId: "plan_pro", tenantId: "tenant-001" };
const topupOptions = { ...redirects, priceId: "topup_10", tenantId: "tenant-003" };

function setup(prices = PRICE_CONFIG) {
  const client = buildClient();
  const checkout = createMollieCheckoutSession(client as unknown as Client, prices, WEBHOOK_URL);
  return { client, checkout };
}

function paymentAnswer(id: string, href: string) {
  return { id, links: { checkout: { href } } };
}

const paymentRequestWith = (fields: Record<string, unknown>) =>
  expect.objectContaining({ paymentRequest: expect.objectContaining(fields) });

describe("createMollieCheckoutSession", () => {
  test("mode omitted defaults to sequenceType 'first' (mandate-setup, regression safeguard for existing callers)", async () => {
    const { client, checkout } = setup();
    const createMock = spyOn(client.payments, "create").mockResolvedValue(
      paymentAnswer("tr_first", MOCK_URL),
    );

    const result = await checkout(stubCtx, proOptions);

    expect(result).toEqual({ url: MOCK_URL, providerCheckoutId: "tr_first" });
    expect(createMock).toHaveBeenCalledWith(paymentRequestWith({ sequenceType: "first" }));
  });

  test("only tenantId and priceId ride in the payment metadata", async () => {
    const { client, checkout } = setup();
    const createMock = spyOn(client.payments, "create").mockResolvedValue(
      paymentAnswer("tr_meta", MOCK_URL),
    );

    await checkout(stubCtx, proOptions);

    expect(createMock).toHaveBeenCalledWith(
      paymentRequestWith({ metadata: { tenantId: "tenant-001", priceId: "plan_pro" } }),
    );
  });

  test("mode='payment': sequenceType becomes 'oneoff' (one-off top-up, no Mandate-setup)", async () => {
    const { client, checkout } = setup();
    const createMock = spyOn(client.payments, "create").mockResolvedValue(
      paymentAnswer("tr_topup", TOPUP_URL),
    );

    const result = await checkout(stubCtx, {
      ...proOptions,
      tenantId: "tenant-002",
      mode: "payment",
    });

    expect(result).toEqual({ url: TOPUP_URL, providerCheckoutId: "tr_topup" });
    expect(createMock).toHaveBeenCalledWith(paymentRequestWith({ sequenceType: "oneoff" }));
  });

  test("price without interval booked as subscription → throws before any payment is created", async () => {
    const { client, checkout } = setup(TOPUP_CONFIG);
    const createMock = spyOn(client.payments, "create");

    await expect(checkout(stubCtx, topupOptions)).rejects.toThrow(/no interval/);
    expect(createMock).not.toHaveBeenCalled();
  });

  test("price without interval with mode='payment' → one-off checkout works", async () => {
    const { checkout } = setup(TOPUP_CONFIG);

    const result = await checkout(stubCtx, { ...topupOptions, mode: "payment" });

    expect(result).toEqual({ url: MOCK_URL, providerCheckoutId: "tr_mock" });
  });

  test("null checkout url: mandate hint only for first payments", async () => {
    const { client, checkout } = setup();
    spyOn(client.payments, "create").mockResolvedValue({ links: {} } as never);
    const base = { ...topupOptions, priceId: "plan_pro" };

    await expect(checkout(stubCtx, base)).rejects.toThrow(/sequenceType=first.*mandates/);
    const oneoff = checkout(stubCtx, { ...base, mode: "payment" });
    await expect(oneoff).rejects.toThrow(/sequenceType=oneoff/);
    await expect(oneoff).rejects.not.toThrow(/mandates/);
  });
});
