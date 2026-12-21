import { createEventStoreExecutor, fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineWriteHandler,
  parseTenantId,
  type Registry,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { DeliveryErrors } from "../constants.ts";
import { countWaitingAttempts, type DeliveryHoldRow } from "../delivery-hold.ts";
import { deliveryHoldEntity, deliveryHoldsTable, HOLD_REASON_MAX_LENGTH } from "../tables.ts";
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
  reason: z.string().trim().min(3).max(HOLD_REASON_MAX_LENGTH),
});

type HoldPayload = z.infer<typeof holdPayloadSchema>;
type HoldScope = Pick<HoldPayload, "heldTenantId" | "channel" | "notificationType">;

// The form still sends a choice made before "everything" was switched on; everything wins.
// undefined: neither a scope nor everything was asked for.
function requestedScope(payload: HoldPayload): HoldScope | undefined {
  if (payload.everything === true) return {};
  const { heldTenantId, channel, notificationType } = payload;
  const named = heldTenantId ?? channel ?? notificationType;
  return named === undefined ? undefined : { heldTenantId, channel, notificationType };
}

// A mistyped target would pause nothing and still look like a hold that waits for mail.
function assertTargetsCanBeHeld(registry: Registry, scope: HoldScope): void {
  const { heldTenantId, channel, notificationType } = scope;
  const unknownTargets: string[] = [];
  if (heldTenantId !== undefined && parseTenantId(heldTenantId) === null) {
    unknownTargets.push("heldTenantId");
  }
  if (channel !== undefined && !queuedChannelNames(registry).has(channel)) {
    unknownTargets.push("channel");
  }
  if (
    notificationType !== undefined &&
    !holdableNotificationTypes(registry).includes(notificationType)
  ) {
    unknownTargets.push("notificationType");
  }
  if (unknownTargets.length === 0) return;
  throw new ValidationError({
    fields: unknownTargets.map((path) => ({
      path,
      code: "invalid_value",
      i18nKey: "errors.validation.invalid_value",
    })),
  });
}

export const holdDeliveryWrite = defineWriteHandler({
  name: "holdDelivery",
  schema: holdPayloadSchema,
  access: { roles: access.systemAdmin },
  agent: { expose: false, risk: "high" },
  description:
    "Pauses queued mails for one tenant, channel or notification type (or everything when everything is true); security mails and in-app messages keep going. Returns the hold id and how many queued messages wait.",
  systemScope: true,
  handler: async (event, ctx) => {
    const scope = requestedScope(event.payload);
    if (scope === undefined) {
      return unprocessable(DeliveryErrors.holdNeedsScope, "delivery.errors.holdNeedsScope");
    }
    assertTargetsCanBeHeld(ctx.registry, scope);
    const db = ctx.systemDb.acknowledgeCrossTenant(HOLD_CROSS_TENANT_REASON);
    const id = generateId();
    const created = await holdExecutor.create(
      {
        id,
        heldTenantId: scope.heldTenantId ?? null,
        channel: scope.channel ?? null,
        notificationType: scope.notificationType ?? null,
        reason: event.payload.reason,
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
