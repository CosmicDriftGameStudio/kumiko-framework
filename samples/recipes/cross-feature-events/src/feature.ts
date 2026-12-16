// Cross-Feature Reactions Sample (Marten gold-standard path)
//
// Demonstrates the Sprint-E pattern for reacting to events across features:
// a writeHandler emits a DOMAIN event via `ctx.events.append(...)` onto the
// aggregate's own stream, and a `r.multiStreamProjection` picks it up
// asynchronously through the event-dispatcher.
//
// Three moving pieces:
//
//   1. `r.defineEvent("short-name", zodSchema)` declares the event shape.
//      Returns a def whose `.name` is the fully-qualified event name —
//      pass that straight to `ctx.events.append` so there's no string to
//      hand-type (and no way to emit an unregistered event: appendEvent
//      rejects at the emit site).
//
//   2. `ctx.events.append({ aggregateId, aggregateType, type, payload })`
//      writes the event onto the aggregate's own stream inside the same
//      transaction as the business write. Commit both or roll back both —
//      no lost events, no orphan events. The event carries real
//      aggregate/version lineage (Marten-aligned).
//
//   3. `r.multiStreamProjection({ name, apply })` declares an async
//      consumer. The event-dispatcher walks the events-table via a
//      persistent cursor and invokes the matching apply() handler
//      at-least-once in events.id order.
//
// With `table` omitted the MSP is a pure side-effect consumer —
// send notifications, post webhooks, sync external systems. The tx
// argument is still live for the apply() if you need it.

import { selectMany, table, upsertByPk, uuid } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createEntityExecutor,
  createTextField,
  defineFeature,
  emitEvent,
  typedPayload,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

// --- Entity ---

export const orderEntity = createEntity({
  name: "pubsub-order",
  table: "read_sample_pubsub_orders",
  fields: {
    customer: createTextField({ personal: { of: "id" }, find: "none", required: true }),
    product: createTextField({ personal: false, reason: "is_business_data", required: true }),
  },
});

// --- Operator read model ---
//
// One row per order, held by the operator tenant: the rows carry the operator's tenant_id, so a session
// of any other tenant sees none of them. Counting per order (instead of +1 per event) keeps a rebuild
// correct: a replay reads moved events under their new tenant. Live, the row keeps its old source tenant
// after a handover; an entity that is transferable needs an apply for system:aggregate.transferred too.

export const OPERATOR_TENANT_ID = "00000000-0000-4000-8000-0000000000f0";

export const operatorOrderCountsTable = table("read_sample_pubsub_operator_counts", {
  orderId: uuid("order_id").primaryKey(),
  sourceTenantId: uuid("source_tenant_id").notNull(),
  tenantId: uuid("tenant_id").notNull(),
});

// --- Subscriber capture (for the integration test) ---
//
// Real consumers would write to a downstream store or call an external
// service. Here we capture in-memory so the test can assert the roundtrip.
// Exported so the test can import + reset between cases.

export type CapturedEvent = {
  readonly type: string;
  readonly payload: { readonly id: unknown; readonly customer: string };
  readonly tenantId: string;
};
export const capturedEvents: CapturedEvent[] = [];
export const invoicedOrderIds: string[] = [];

// --- Feature ---

export const pubsubOrderFeature = defineFeature("pubsubOrders", (r) => {
  r.entity(orderEntity);

  // Define the event shape once. The returned `.name` is the qualified
  // name ("pubsub-orders:event:order-placed") — pass it to ctx.events.append.
  const orderPlaced = r.defineEvent(
    "order-placed",
    z.object({ id: z.string(), customer: z.string(), product: z.string() }),
    { piiFields: "none" },
  );

  const { executor: orderExecutor } = createEntityExecutor(orderEntity);

  r.writeHandler({
    name: "order:place",
    schema: z.object({ customer: z.string().min(1), product: z.string().min(1) }),
    handler: async (event, ctx) => {
      const result = await orderExecutor.create(event.payload, event.user, ctx.db);
      if (result.isSuccess) {
        // emitEvent runs inside the executor's TX and is typed against
        // the orderPlaced event-def — a wrong payload shape is a compile
        // error, not a runtime Zod reject. The event lands on the order's
        // OWN stream (aggregateType "pubsub-order"), with the correct
        // version bumped automatically. Schema validation still runs at
        // append-time; a mismatch rolls back the whole write. The create already put version 1 on
        // the stream, so the follow-up event is pinned to result.data.event.version.
        await emitEvent(ctx, orderPlaced, {
          aggregateId: String(result.data.id),
          aggregateType: "pubsub-order",
          payload: {
            id: String(result.data.id),
            customer: event.payload.customer,
            product: event.payload.product,
          },
          expectedVersion: result.data.event.version,
        });
      }
      return result;
    },
    access: { roles: ["Admin", "Customer"] },
  });

  // A job can react to the same event. `catchUp: true` gives the job its own
  // consumer cursor that starts at the beginning of the event store, so a job
  // added to a running app also processes the orders placed before it existed.
  // Without catchUp the job only sees events appended after its deploy.
  r.job({
    name: "invoice-order",
    trigger: { on: orderPlaced.name, catchUp: true },
    runIn: "worker",
    handler: async (payload) => {
      const order = orderPlaced.schema.parse(payload);
      invoicedOrderIds.push(order.id);
    },
  });

  // Async consumer — Marten-style. Fires after commit, via the event-
  // dispatcher. No `table` means this MSP is pure side-effect (no state
  // persisted). Delivery is at-least-once and ordered per consumer.
  r.multiStreamProjection({
    name: "record-order-placed",
    apply: {
      [orderPlaced.name]: async (event) => {
        const payload = typedPayload(event, orderPlaced);
        capturedEvents.push({
          type: event.type,
          payload,
          tenantId: event.tenantId,
        });
      },
    },
  });

  // Read side: runs in the caller's tenant scope, so the operator tenant sees every counter row and any
  // other tenant sees none.
  r.queryHandler({
    name: "operator:counts",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async (_query, ctx) => ({
      rows: await selectMany<{ sourceTenantId: string }>(ctx.db, operatorOrderCountsTable),
    }),
  });

  // How far the projection has processed the event log. created_at is set when the writing transaction
  // starts, so an older event can still commit behind a newer one: a dashboard shows a day only once this
  // timestamp, or a caughtUp reading, is past the end of the day plus a margin longer than the longest
  // transaction. ctx.dispatch.projectionProgress reads the cursor, not the projection's rows,
  // and needs neither systemDb nor unsafeRaw. Allowed only for the target tenant of a crossTenant projection
  // (or an r.systemScope() handler); the cursor is global, so any other tenant would see foreign activity.
  r.queryHandler({
    name: "operator:progress",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async (_query, ctx) => {
      const progress = await ctx.dispatch.projectionProgress(
        "pubsub-orders:projection:operator-order-counts",
      );
      return {
        progress: progress && {
          processedUpTo: progress.lastEventCreatedAt.toString(),
          caughtUp: progress.caughtUp,
        },
      };
    },
  });

  // Cross-tenant MSP: records the orders of every tenant as rows of the operator tenant. `crossTenant`
  // makes the apply run in the operator tenant's scope, so each row belongs to it; every order of
  // another tenant is counted in the escape-hatch metric and audited as "cross-tenant-read" once
  // per reporting window. `reason` is checked at boot like an escapeHatch reason.
  r.multiStreamProjection({
    name: "operator-order-counts",
    table: operatorOrderCountsTable,
    crossTenant: {
      targetTenant: () => OPERATOR_TENANT_ID,
      reason: "operator dashboard shows how many orders each tenant placed",
    },
    apply: {
      [orderPlaced.name]: async (event, tx) => {
        await upsertByPk(tx, operatorOrderCountsTable, {
          orderId: event.aggregateId,
          sourceTenantId: event.tenantId,
          tenantId: OPERATOR_TENANT_ID,
        });
      },
    },
  });
});
