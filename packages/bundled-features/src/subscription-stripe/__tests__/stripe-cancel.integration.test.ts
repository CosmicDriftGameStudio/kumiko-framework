// cancelSubscriptionForTenant against the real Stripe plugin: whose subscription ends, when the
// provider is asked at all and what a failure of it answers.

import { beforeAll, describe, expect, test } from "bun:test";
import { createTenantDb, transaction } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { probeWriteHandler } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  TERMINATION_PROVIDER_LOCK_KEY,
  TERMINATION_PROVIDER_LOCK_NAMESPACE,
} from "../../billing-foundation/consumer-protection/termination-provider-lock.ts";
import {
  cancelSubscriptionForTenant,
  SubscriptionCancelTimings,
} from "../../billing-foundation/index.ts";
import { stripeSuite } from "./stripe-stage.ts";

const { immediately, periodEnd } = SubscriptionCancelTimings;
const cancelHandler = (roles: readonly string[]) =>
  probeWriteHandler(
    "cancel",
    z.object({
      tenantId: z.string(),
      when: z.enum([immediately, periodEnd]).default(immediately),
      hoursFromNow: z.number().default(0),
    }),
    (ctx, { hoursFromNow, ...cancel }) => {
      const now = Temporal.Now.instant().add({ hours: hoursFromNow });
      return cancelSubscriptionForTenant(ctx, { ...cancel, now });
    },
    roles,
  );
const app = defineFeature("cancel-app", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.writeHandler(cancelHandler(["TenantAdmin"]));
});
const systemApp = defineFeature("cancel-system", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.systemScope();
  r.writeHandler(cancelHandler(["SystemAdmin"]));
});
const CANCEL = "cancel-app:write:cancel";
const CANCEL_AS_SYSTEM = "cancel-system:write:cancel";

const { stack, api, operator, configure, as } = stripeSuite({ features: [app, systemApp] });
beforeAll(() => configure("billing-live", true));
const cancelAsSystem = (tenantId: string, more: object = {}) =>
  stack.http.writeOk(CANCEL_AS_SYSTEM, { tenantId, ...more }, operator);

async function subscriber(status = "active") {
  const tenant = as();
  await tenant.subscribe({ status });
  return tenant;
}

const DONE = { cancelled: true };
const ALREADY = { cancelled: false, reason: "already_canceled" };

describe("the subscription ends at Stripe", () => {
  test("at once when a system handler names the tenant", async () => {
    const tenant = await subscriber();
    expect(await cancelAsSystem(tenant.tenantId)).toEqual(DONE);
    expect(api.writes).toMatchObject([{ method: "DELETE", path: tenant.path }]);
  });

  test("at once when its own admin cancels without system scope", async () => {
    const tenant = await subscriber();
    expect(await tenant.write(CANCEL, { tenantId: tenant.tenantId })).toEqual(DONE);
    expect(api.writes).toMatchObject([{ method: "DELETE", path: tenant.path }]);
  });

  test("with its period when asked to, by an update instead of a delete", async () => {
    const tenant = await subscriber();
    expect(await cancelAsSystem(tenant.tenantId, { when: periodEnd })).toEqual(DONE);
    const form = { cancel_at_period_end: "true" };
    expect(api.writes).toEqual([{ method: "POST", path: tenant.path, form }]);
  });

  test("once the tenant's termination lock is free, not before", async () => {
    const { tenantId } = await subscriber();
    const lock = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    const holder = transaction(stack.db, async (tx) => {
      await createTenantDb({ db: tx, tenantId }).advisoryXactLock(
        TERMINATION_PROVIDER_LOCK_NAMESPACE,
        TERMINATION_PROVIDER_LOCK_KEY,
      );
      held.resolve();
      await lock.promise;
    });
    await held.promise;

    const cancel = cancelAsSystem(tenantId);
    expect(await Promise.race([cancel, Bun.sleep(300).then(() => "waiting")])).toBe("waiting");
    expect(api.writes).toEqual([]);

    lock.resolve();
    await holder;
    expect(await cancel).toEqual(DONE);
    expect(api.writes).toHaveLength(1);
  });
});

describe("Stripe is not asked", () => {
  test("for a tenant without a subscription", async () => {
    const none = { cancelled: false, reason: "no_subscription" };
    expect(await cancelAsSystem(as().tenantId)).toEqual(none);
    expect(api.writes).toEqual([]);
  });

  test("for a subscription that is already canceled", async () => {
    const tenant = await subscriber();
    await tenant.cancel();
    expect(await tenant.subscriptions()).toMatchObject([{ status: "canceled" }]);
    expect(await cancelAsSystem(tenant.tenantId)).toEqual(ALREADY);
    expect(api.writes).toEqual([]);
  });

  test("for an incomplete subscription once it is stale, only while it is fresh", async () => {
    const tenant = await subscriber("incomplete");
    expect(await tenant.subscriptions()).toMatchObject([{ status: "incomplete" }]);
    expect(await cancelAsSystem(tenant.tenantId, { hoursFromNow: 48 })).toEqual(ALREADY);
    expect(api.writes).toEqual([]);

    expect(await cancelAsSystem(tenant.tenantId)).toEqual(DONE);
    expect(api.writes).toHaveLength(1);
  });

  test("for another tenant's subscription without system scope", async () => {
    const { tenantId } = await subscriber();
    const error = await as().refusal(CANCEL, { tenantId });
    expect(error.httpStatus).toBe(500);
    expect(JSON.stringify(error)).toContain("requires ctx.systemDb");
    expect(api.writes).toEqual([]);
  });
});

test("a failure of Stripe answers 422 provider_cancel_failed, not an untyped 500", async () => {
  const { tenantId } = await subscriber();
  api.failCancels();
  const error = await stack.http.writeErr(CANCEL_AS_SYSTEM, { tenantId }, operator);
  expect(error).toMatchObject({
    httpStatus: 422,
    details: { reason: "provider_cancel_failed" },
  });
});
