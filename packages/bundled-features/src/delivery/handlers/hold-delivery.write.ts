import { createEventStoreExecutor, fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineWriteHandler,
  parseTenantId,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { DeliveryErrors } from "../constants.ts";
import { countWaitingAttempts, type DeliveryHoldRow } from "../delivery-hold.ts";
import { deliveryHoldEntity, deliveryHoldsTable } from "../tables.ts";
import { holdableNotificationTypes, queuedChannelNames } from "./hold-options.query.ts";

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

const EVERYTHING: Pick<
  z.infer<typeof holdPayloadSchema>,
  "heldTenantId" | "channel" | "notificationType"
> = {};

export const holdDeliveryWrite = defineWriteHandler({
  name: "holdDelivery",
  schema: holdPayloadSchema,
  access: { roles: access.systemAdmin },
  agent: { expose: false, risk: "high" },
  description:
    "Pauses queued mails for one tenant, channel or notification type (or everything when everything is true); security mails and in-app messages keep going. Returns the hold id and how many queued messages wait.",
  systemScope: true,
  handler: async (event, ctx) => {
    const { everything, reason } = event.payload;
    // The form still sends a choice made before "everything" was switched on; everything wins.
    const { heldTenantId, channel, notificationType } =
      everything === true ? EVERYTHING : event.payload;
    if (
      heldTenantId === undefined &&
      channel === undefined &&
      notificationType === undefined &&
      everything !== true
    ) {
      return unprocessable(DeliveryErrors.holdNeedsScope, "delivery.errors.holdNeedsScope");
    }
    // A mistyped target would pause nothing and still look like a hold that waits for mail.
    const unknownTargets = [
      heldTenantId !== undefined && parseTenantId(heldTenantId) === null && "heldTenantId",
      channel !== undefined && !queuedChannelNames(ctx.registry).has(channel) && "channel",
      notificationType !== undefined &&
        !holdableNotificationTypes(ctx.registry).includes(notificationType) &&
        "notificationType",
    ].filter((path) => path !== false);
    if (unknownTargets.length > 0) {
      throw new ValidationError({
        fields: unknownTargets.map((path) => ({
          path,
          code: "invalid_value",
          i18nKey: "errors.validation.invalid_value",
        })),
      });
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
