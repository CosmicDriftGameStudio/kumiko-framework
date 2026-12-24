// Several positions on one Stripe subscription: projected from the webhook, set by the app and
// sent along with a checkout. What the real SDK sends is what a local Stripe API received.

import { beforeAll, describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { probeWriteHandler } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { setSubscriptionQuantities } from "../../billing-foundation/index.ts";
import {
  ADDON_PRICE,
  CHECKOUT_URL,
  EXTRA_PRICE,
  PLAN_PRICE,
  SEAT_PRICE,
  stripeSuite,
} from "./stripe-stage.ts";

const setQuantities = (roles: readonly string[]) =>
  probeWriteHandler(
    "set-quantities",
    z.object({
      tenantId: z.string().exactOptional(),
      quantities: z.array(z.object({ priceId: z.string(), quantity: z.number().int() })),
    }),
    setSubscriptionQuantities,
    roles,
  );
const app = defineFeature("quantities-app", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.writeHandler(setQuantities(["TenantAdmin"]));
});
const systemApp = defineFeature("quantities-system", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.systemScope();
  r.writeHandler(setQuantities(["SystemAdmin"]));
});
const SET = "quantities-app:write:set-quantities";
const SET_AS_SYSTEM = "quantities-system:write:set-quantities";
const seats = (quantity: number) => [{ priceId: SEAT_PRICE, quantity }];

const { stack, api, operator, configure, as } = stripeSuite({ features: [app, systemApp] });
beforeAll(() => configure("billing-live", true));

async function subscriber() {
  const tenant = as();
  await tenant.subscribe({ positions: { [PLAN_PRICE]: 1, [SEAT_PRICE]: 3, [EXTRA_PRICE]: 1 } });
  return tenant;
}

test("a subscription is stored with every position, its tier from the plan's", async () => {
  const [subscription] = await (await subscriber()).subscriptions();
  expect(subscription?.["tier"]).toBe("pro");
  expect(subscription?.["items"]).toEqual([
    { priceId: PLAN_PRICE, quantity: 1 },
    { priceId: SEAT_PRICE, quantity: 3 },
    { priceId: EXTRA_PRICE, quantity: 1 },
  ]);
});

describe("setSubscriptionQuantities", () => {
  test("changes, adds and removes positions in one prorated update", async () => {
    const tenant = await subscriber();
    const added = { priceId: ADDON_PRICE, quantity: 2 };
    const removed = { priceId: EXTRA_PRICE, quantity: 0 };
    await tenant.write(SET, { quantities: [...seats(5), added, removed] });

    const form = {
      proration_behavior: "create_prorations",
      "items[0][id]": `si_${SEAT_PRICE}`,
      "items[0][quantity]": "5",
      "items[1][price]": ADDON_PRICE,
      "items[1][quantity]": "2",
      "items[2][id]": `si_${EXTRA_PRICE}`,
      "items[2][deleted]": "true",
    };
    expect(api.writes).toEqual([{ method: "POST", path: tenant.path, form }]);
  });

  test("a system handler reaches the tenant it names, any handler the caller's own", async () => {
    const tenant = await subscriber();
    await subscriber();
    const { tenantId, asSystemAdmin } = tenant;
    await stack.http.writeOk(SET_AS_SYSTEM, { tenantId, quantities: seats(6) }, operator);
    await tenant.write(SET, { quantities: seats(2) });
    await stack.http.writeOk(SET_AS_SYSTEM, { quantities: seats(4) }, asSystemAdmin);

    expect(api.writes.map(({ path }) => path)).toEqual([tenant.path, tenant.path, tenant.path]);
    expect(api.writes.map(({ form }) => form["items[0][id]"])).toEqual(
      Array(3).fill(`si_${SEAT_PRICE}`),
    );
    expect(api.writes.map(({ form }) => form["items[0][quantity]"])).toStrictEqual(["6", "2", "4"]);
  });

  test("without system scope another tenant's subscription is out of reach", async () => {
    const { tenantId } = await subscriber();
    const error = await as().refusal(SET, { tenantId, quantities: seats(9) });
    expect(error.httpStatus).toBe(500);
    expect(JSON.stringify(error)).toContain("requires ctx.systemDb");
    expect(api.writes).toEqual([]);
  });

  test.each([["price_not_listed"], [PLAN_PRICE]])(
    "%s is no quantity price and refused before Stripe is asked",
    async (priceId) => {
      const tenant = await subscriber();
      const error = await tenant.refusal(SET, { quantities: [{ priceId, quantity: 2 }] });
      expect(error).toMatchObject({
        httpStatus: 422,
        details: { reason: "quantity_price_not_allowed" },
      });
      expect(api.writes).toEqual([]);
    },
  );
});

describe("a checkout with further positions", () => {
  test("sends them and the automatic tax to Stripe", async () => {
    const lineItems = seats(4);
    const opened = await as().checkout({ priceId: PLAN_PRICE, lineItems, automaticTax: true });
    expect(opened.url).toBe(CHECKOUT_URL);
    const form = {
      mode: "subscription",
      "line_items[0][price]": PLAN_PRICE,
      "line_items[0][quantity]": "1",
      "line_items[1][price]": SEAT_PRICE,
      "line_items[1][quantity]": "4",
      "automatic_tax[enabled]": "true",
      "tax_id_collection[enabled]": "true",
    };
    expect(api.writes).toMatchObject([{ path: "/v1/checkout/sessions", form }]);
  });

  test("more than fit next to the plan are refused before Stripe is asked", async () => {
    const lineItems = Array.from({ length: 20 }, () => seats(1)).flat();
    expect(await as().checkoutRefusal({ priceId: PLAN_PRICE, lineItems })).toMatchObject({
      httpStatus: 422,
      details: { reason: "too_many_line_items" },
    });
    expect(api.writes).toEqual([]);
  });
});
