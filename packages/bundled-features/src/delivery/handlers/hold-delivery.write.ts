import { createEventStoreExecutor, fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { DeliveryErrors } from "../constants.ts";
import { countWaitingAttempts, type DeliveryHoldRow } from "../delivery-hold.ts";
import { deliveryHoldEntity, deliveryHoldsTable } from "../tables.ts";

export const holdExecutor = createEventStoreExecutor(deliveryHoldsTable, deliveryHoldEntity, {
  entityName: "delivery-hold",
});

export const HOLD_CROSS_TENANT_REASON =
  "delivery holds are platform-wide rows of the system tenant, set only by the platform operator";

const holdPayloadSchema = z.object({
  heldTenantId: z.string().min(1).optional(),
  channel: z.string().min(1).optional(),
  notificationType: z.string().min(1).optional(),
  everything: z.boolean().optional(),
  reason: z.string().trim().min(3).max(200),
});

export const holdDeliveryWrite = defineWriteHandler({
  name: "holdDelivery",
  schema: holdPayloadSchema,
  access: { roles: access.systemAdmin },
  agent: { expose: false, risk: "high" },
  description:
    "Pauses queued mails for one tenant, channel or notification type (or everything when everything is true); security mails and in-app messages keep going. Returns the hold id and how many queued messages wait.",
  systemScope: true,
  handler: async (event, ctx) => {
    const { heldTenantId, channel, notificationType, everything, reason } = event.payload;
    if (
      heldTenantId === undefined &&
      channel === undefined &&
      notificationType === undefined &&
      everything !== true
    ) {
      return unprocessable(DeliveryErrors.holdNeedsScope, "delivery.errors.holdNeedsScope");
    }
    const db = ctx.systemDb.acknowledgeCrossTenant(HOLD_CROSS_TENANT_REASON);
    const id = generateId();
    const created = await holdExecutor.create(
      {
        id,
        heldTenantId: heldTenantId ?? null,
        channel: channel ?? null,
        notificationType: notificationType ?? null,
        reason,
        status: "active",
        releaseMode: null,
        releasedAt: null,
        setByUserId: event.user.id,
      },
      createSystemUser(SYSTEM_TENANT_ID),
      db,
    );
    if (!created.isSuccess) return created;
    const hold = await fetchOne<DeliveryHoldRow>(db, deliveryHoldsTable, { id });
    const waiting = hold === undefined ? 0 : await countWaitingAttempts(db, ctx.registry, hold);
    return { isSuccess: true, data: { id, waiting } };
  },
});
