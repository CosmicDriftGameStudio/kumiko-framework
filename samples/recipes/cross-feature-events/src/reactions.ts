// Cross-Feature Reactions Sample, the reacting feature. It imports nothing from feature.ts: it knows
// the publisher by its feature name and its event name.

// #region consumed-event
import { selectMany, table, upsertByPk, uuid } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

// "<feature>:event:<short-name>", both parts in kebab-case
export const ORDER_PLACED = "pubsub-orders:event:order-placed";

// The fields this feature relies on. Without the import, TypeScript cannot check them.
const orderPlacedPayload = z.object({ id: z.string(), customer: z.string(), product: z.string() });
// #endregion consumed-event

// Counted per order, not +1 per event: a replay reads transferred events under their new tenant.
// An entity that is transferable needs an apply for system:aggregate.transferred too.
// #region operator-table
export const OPERATOR_TENANT_ID = "00000000-0000-4000-8000-0000000000f0";

export const operatorOrderCountsTable = table("read_sample_pubsub_operator_counts", {
  orderId: uuid("order_id").primaryKey(),
  sourceTenantId: uuid("source_tenant_id").notNull(),
  tenantId: uuid("tenant_id").notNull(),
});
// #endregion operator-table

// Captured in memory so the test can assert the roundtrip; a real consumer calls its downstream system.
export type CapturedEvent = {
  readonly type: string;
  readonly payload: z.infer<typeof orderPlacedPayload>;
  readonly tenantId: string;
};
export const capturedEvents: CapturedEvent[] = [];
export const invoicedOrderIds: string[] = [];

export const orderReactionsFeature = defineFeature("orderReactions", (r) => {
  // #region record-order-placed
  r.requires({ features: ["pubsubOrders"] });

  // No `table`: a pure side-effect consumer, delivered at least once.
  r.multiStreamProjection({
    name: "record-order-placed",
    apply: {
      [ORDER_PLACED]: async (event) => {
        capturedEvents.push({
          type: event.type,
          payload: orderPlacedPayload.parse(event.payload),
          tenantId: event.tenantId,
        });
      },
    },
  });
  // #endregion record-order-placed

  // #region invoice-job
  // catchUp gives the job its own cursor from the start of the event store, so a job added to a
  // running app also processes the orders placed before its deploy.
  r.job({
    name: "invoice-order",
    trigger: { on: ORDER_PLACED, catchUp: true },
    runIn: "worker",
    handler: async (payload) => {
      const order = orderPlacedPayload.parse(payload);
      invoicedOrderIds.push(order.id);
    },
  });
  // #endregion invoice-job

  // Runs in the caller's tenant scope, so only the operator tenant sees counter rows.
  r.queryHandler({
    name: "operator:counts",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async (_query, ctx) => ({
      rows: await selectMany<{ sourceTenantId: string }>(ctx.db, operatorOrderCountsTable),
    }),
  });

  // An older event can commit behind a newer one (created_at is the transaction start), so treat a
  // day as complete only with a margin longer than the longest transaction. Only the target tenant of
  // a crossTenant projection may read the cursor: it is global and would show foreign activity.
  r.queryHandler({
    name: "operator:progress",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async (_query, ctx) => {
      const progress = await ctx.dispatch.projectionProgress(
        "order-reactions:projection:operator-order-counts",
      );
      return {
        progress: progress && {
          processedUpTo: progress.lastEventCreatedAt.toString(),
          caughtUp: progress.caughtUp,
        },
      };
    },
  });

  // crossTenant runs apply in the operator tenant's scope; each foreign order is metered and audited.
  // #region operator-projection
  r.multiStreamProjection({
    name: "operator-order-counts",
    table: operatorOrderCountsTable,
    crossTenant: {
      targetTenant: () => OPERATOR_TENANT_ID,
      reason: "operator dashboard shows how many orders each tenant placed",
    },
    apply: {
      [ORDER_PLACED]: async (event, tx) => {
        await upsertByPk(tx, operatorOrderCountsTable, {
          orderId: event.aggregateId,
          sourceTenantId: event.tenantId,
          tenantId: OPERATOR_TENANT_ID,
        });
      },
    },
  });
  // #endregion operator-projection
});
