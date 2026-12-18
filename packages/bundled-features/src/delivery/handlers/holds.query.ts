import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import { resolveUserDisplayNames } from "../../user/index.ts";
import { countWaitingAttempts, type DeliveryHoldRow } from "../delivery-hold.ts";
import { createNotificationLabeller, declaredTextOr } from "../notification-label.ts";
import { deliveryHoldsTable } from "../tables.ts";
import { loadTenantNames } from "../tenant-names.ts";
import { HOLD_CROSS_TENANT_REASON } from "./hold-delivery.write.ts";

export const holdsQuery = defineQueryHandler({
  name: "holds",
  schema: z.object({}),
  access: { roles: access.systemAdmin },
  agent: { expose: false },
  description:
    "Lists the delivery holds, newest first, each with the number of queued messages it holds back right now.",
  systemScope: true,
  handler: async (_query, ctx) => {
    const db = ctx.systemDb.acknowledgeCrossTenant(HOLD_CROSS_TENANT_REASON);
    const i18n = createDeclaredI18n(ctx.registry);
    const text = (key: string, params?: Record<string, string>) => i18n.t(key, ctx.locale, params);
    const notificationLabel = createNotificationLabeller(ctx.registry, ctx.locale);
    const holds = await selectMany<
      DeliveryHoldRow & { setByUserId: string | null; releasedByUserId: string | null }
    >(
      db,
      deliveryHoldsTable,
      { tenantId: SYSTEM_TENANT_ID },
      { orderBy: { col: "insertedAt", direction: "desc" }, limit: 200 },
    );
    const tenantNames = await loadTenantNames(
      db,
      holds.flatMap((hold) => (hold.heldTenantId ? [hold.heldTenantId] : [])),
    );
    const setterIds = [
      ...new Set(holds.flatMap((hold) => (hold.setByUserId ? [hold.setByUserId] : []))),
    ];
    const setterNames =
      setterIds.length === 0
        ? new Map<string, string>()
        : await resolveUserDisplayNames(db, setterIds);
    return {
      rows: await Promise.all(
        holds.map(async (hold) => {
          const waiting =
            hold.status === "active" ? await countWaitingAttempts(db, ctx.registry, hold) : 0;
          return {
            id: hold.id,
            heldTenantId: hold.heldTenantId,
            channel: hold.channel,
            notificationType: hold.notificationType,
            reason: hold.reason,
            status: hold.status,
            releaseMode: hold.releaseMode,
            releasedAt: hold.releasedAt,
            setByUserId: hold.setByUserId,
            releasedByUserId: hold.releasedByUserId,
            what:
              hold.notificationType === null
                ? text("delivery.holdForm.all.message")
                : notificationLabel(hold.notificationType),
            where: holdPlaceText(hold, tenantNames, text, (channel) =>
              declaredTextOr(i18n, `delivery.channel.${channel}`, ctx.locale, channel),
            ),
            reasonText: [hold.reason, setterNames.get(hold.setByUserId ?? "")]
              .filter((part) => part !== undefined)
              .join(" \u00b7 "),
            state: hold.status === "active" ? "active" : `released-${hold.releaseMode ?? "send"}`,
            // Row-action payloads take row fields only, so the two release modes ride along as values.
            sendMode: "send",
            discardMode: "discard",
            insertedAt: hold.insertedAt,
            waiting,
            // Empty for nothing waiting, so the cell stays quiet; the number alone says little on a phone.
            waitingText:
              waiting === 0 ? "" : text("delivery.holds.waiting", { waiting: String(waiting) }),
          };
        }),
      ),
    };
  },
});

function holdPlaceText(
  hold: DeliveryHoldRow,
  tenantNames: ReadonlyMap<string, string>,
  text: (key: string) => string,
  channelLabel: (channel: string) => string,
): string {
  const tenant =
    hold.heldTenantId === null
      ? text("delivery.holdForm.all.tenant")
      : (tenantNames.get(hold.heldTenantId) ?? hold.heldTenantId);
  const channel =
    hold.channel === null ? text("delivery.holdForm.all.channel") : channelLabel(hold.channel);
  return `${tenant} \u00b7 ${channel}`;
}
