// Cross-Feature Reactions Sample
//
// The publishing feature. A write handler appends a domain event to the order's own stream, in the
// same transaction as the order. reactions.ts holds the feature that reacts to it.

// #region setup
import {
  createEntity,
  createEntityExecutor,
  createTextField,
  defineFeature,
  emitEvent,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

export const orderEntity = createEntity({
  name: "pubsub-order",
  table: "read_sample_pubsub_orders",
  fields: {
    customer: createTextField({ personal: { of: "id" }, find: "none", required: true }),
    product: createTextField({ personal: false, reason: "is_business_data", required: true }),
  },
});

const { executor: orderExecutor } = createEntityExecutor(orderEntity);
// #endregion setup

export const pubsubOrderFeature = defineFeature("pubsubOrders", (r) => {
  r.entity(orderEntity);

  // #region define-event
  const orderPlaced = r.defineEvent(
    "order-placed",
    z.object({ id: z.string(), customer: z.string(), product: z.string() }),
    // The order itself is the subject, as on the entity: erasing the order's key also blanks the name in the event.
    { piiFields: { customer: { personal: "self" } } },
  );
  // #endregion define-event

  // #region place-order
  r.writeHandler({
    name: "order:place",
    schema: z.object({ customer: z.string().min(1), product: z.string().min(1) }),
    handler: async (event, ctx) => {
      const result = await orderExecutor.create(event.payload, event.user, ctx.db);
      if (result.isSuccess) {
        // The create already wrote version 1 on this stream: pinning the version makes a
        // concurrent write fail the append instead of interleaving.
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
  // #endregion place-order
});
