// ctx.notify in a write handler must not touch the app pool while the transaction of the handler
// holds a connection (deadlock once the pool is used up) and must not outlive a rolled-back write.
// Delivery runs after the commit; with `immediate` inside the write, on the pool for work outside
// the transaction.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type NotifyResult,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { outcomeOf, probeWriteHandler, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import { DELIVERY_ATTEMPT_AGGREGATE_TYPE, DELIVERY_CHANNEL_EXTENSION } from "../constants.ts";
import { adminOf, deliverySuite } from "./delivery-stage.ts";

const POOL_MAX = 2;
const NOTIFY = "app:write:notify";

/** Holds every caller until as many arrived as the pool has connections. */
function createBarrier(): () => Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  let arrived = 0;
  return () => {
    arrived += 1;
    if (arrived === POOL_MAX) resolve();
    return promise;
  };
}
let waitForAllWrites = createBarrier();

const queuedSends: string[] = [];
const queuedChannel = defineFeature("queued-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "queuedProbe",
    mode: "queued",
    send: async (address) => {
      queuedSends.push(address);
      return { status: "sent" };
    },
  });
});

const appFeature = defineFeature("app", (r) => {
  r.requires({ features: ["delivery"] });
  const call = z.object({
    broadcastTo: z.string().optional(),
    route: z.object({ queuedProbe: z.string() }).optional(),
    immediate: z.boolean().optional(),
    failAfterNotify: z.boolean().optional(),
    holdTransaction: z.boolean().optional(),
  });
  r.writeHandler(
    probeWriteHandler("notify", call, async (ctx, payload) => {
      const { broadcastTo, route = {}, immediate = false } = payload;
      if (payload.holdTransaction) await waitForAllWrites();
      const target = broadcastTo === undefined ? { route } : { to: { tenant: broadcastTo } };
      const message = { ...target, data: { title: "Maintenance" }, immediate };
      const result = await ctx.notify?.("app:notify:maintenance", message);
      if (payload.failAfterNotify) throw new Error("handler failed after notify");
      return result;
    }),
  );
});

const { stack, member } = deliverySuite({
  poolMax: POOL_MAX,
  jobs: "worker",
  channels: [createChannelInAppFeature(), queuedChannel],
  features: [appFeature],
  service: () => ({ tenantUserIdsQuery: TenantQueries.resolveUserIds }),
});

/** A tenant with three members and an admin who is none of them. */
async function team() {
  const tenantId = await storedTenant(stack);
  const members = [];
  for (const _ of [1, 2, 3]) members.push((await member(undefined, { tenantId })).id);
  return { tenantId, members: members.sort(), admin: adminOf({ tenantId }) };
}
type Team = Awaited<ReturnType<typeof team>>;

/** The recipient of every message in the app inbox of the tenant, sorted. */
async function inboxOf({ tenantId }: Team): Promise<string[]> {
  const rows = await selectMany<{ userId: string }>(stack.db, inAppMessagesTable, { tenantId });
  return rows.map(({ userId }) => userId).sort();
}
const attemptEventsOf = (tenantId: TenantId) =>
  storedEvents(stack.db, { tenantId, aggregateType: DELIVERY_ATTEMPT_AGGREGATE_TYPE });

describe("writes that hold every connection of the pool", () => {
  test.each([
    ["after the commit", false],
    ["at once", true],
  ])("all finish and reach everyone %s", async (_title, immediate) => {
    waitForAllWrites = createBarrier();
    const own = await team();
    const call = { broadcastTo: own.tenantId, immediate, holdTransaction: true };
    const results = await Promise.all(
      Array.from({ length: POOL_MAX }, () =>
        stack.http.writeOk<NotifyResult>(NOTIFY, call, own.admin),
      ),
    );

    const reached = results.map((result) =>
      result.kind === "deferred"
        ? ["deferred"]
        : result.deliveries.map(({ recipientId, status }) => `${recipientId} ${status}`).sort(),
    );
    const expected = immediate ? own.members.map((id) => `${id} sent`) : ["deferred"];
    expect(reached).toEqual(Array.from({ length: POOL_MAX }, () => expected));
    expect(await inboxOf(own)).toEqual(own.members.flatMap((id) => [id, id]));
  });
});

test.each([[false], [true]])(
  "a broadcast to another tenant fails the write itself, immediate %p",
  async (immediate) => {
    const own = await team();
    const foreign = await team();
    const call = { broadcastTo: foreign.tenantId, immediate };
    const response = await stack.http.write(NOTIFY, call, own.admin);
    expect(await outcomeOf(response)).toBe("403 notify_foreign_tenant_broadcast");
    for (const { tenantId } of [own, foreign]) {
      expect(await attemptEventsOf(tenantId)).toEqual([]);
    }
  },
);

test("a rolled-back broadcast reaches nobody, the committed one everybody", async () => {
  const own = await team();
  const call = { broadcastTo: own.tenantId };
  const failing = { ...call, failAfterNotify: true };
  expect((await stack.http.write(NOTIFY, failing, own.admin)).ok).toBe(false);
  expect(await inboxOf(own)).toEqual([]);

  await stack.http.writeOk(NOTIFY, call, own.admin);
  expect(await inboxOf(own)).toEqual(own.members);
});

test("a rolled-back write leaves neither event nor job, a committed one leaves both", async () => {
  const rolledBack = await team();
  const committed = await team();
  const failing = { route: { queuedProbe: "rolled-back" }, failAfterNotify: true };
  expect((await stack.http.write(NOTIFY, failing, rolledBack.admin)).ok).toBe(false);
  const call = { route: { queuedProbe: "committed" } };
  await stack.http.writeOk(NOTIFY, call, committed.admin);
  await stack.drainJobs();

  expect(await attemptEventsOf(rolledBack.tenantId)).toEqual([]);
  expect((await attemptEventsOf(committed.tenantId)).length).toBeGreaterThan(0);
  expect(queuedSends).toEqual(["committed"]);
});
