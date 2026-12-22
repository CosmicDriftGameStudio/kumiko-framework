import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import { decryptStoredPii } from "../../shared/index.ts";
import { resolveUserDisplayNames } from "../../user/index.ts";
import { countWaitingAttempts, type DeliveryHoldRow } from "../delivery-hold.ts";
import { createNotificationLabeller, declaredTextOr } from "../notification-label.ts";
import { deliveryHoldsTable } from "../tables.ts";
import { loadTenantNames } from "../tenant-names.ts";
import { HOLD_CROSS_TENANT_REASON } from "./hold-delivery.write.ts";

const RELEASED_HOLDS_LIMIT = 200;

export const holdsQuery = defineQueryHandler({
  name: "holds",
  schema: z.object({}),
  access: { roles: access.systemAdmin },
  agent: { expose: false },
  description:
    "Lists the delivery holds, all active ones first and then the 200 latest released ones, each group newest first, each with the number of queued messages it holds back right now.",
  systemScope: true,
  handler: async (_query, ctx) => {
    const db = ctx.systemDb.acknowledgeCrossTenant(HOLD_CROSS_TENANT_REASON);
    const i18n = createDeclaredI18n(ctx.registry);
    const text = (key: string, params?: Record<string, string>) => i18n.t(key, ctx.locale, params);
    const notificationLabel = createNotificationLabeller(ctx.registry, ctx.locale);
    const holdsWithStatus = (status: DeliveryHoldRow["status"], limit?: number) =>
      selectMany<DeliveryHoldRow & { setByUserId: string | null; releasedByUserId: string | null }>(
        db,
        deliveryHoldsTable,
        { tenantId: SYSTEM_TENANT_ID, status },
        {
          orderBy: { col: "insertedAt", direction: "desc" },
          ...(limit !== undefined && { limit }),
        },
      );
    // An active hold still blocks mail, so it never drops off the list; only the history is capped.
    const holds = [
      ...(await holdsWithStatus("active")),
      ...(await holdsWithStatus("released", RELEASED_HOLDS_LIMIT)),
    ];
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
          const storedReason = await decryptStoredPii(hold.reason, "reason", "delivery-holds");
          const reason = storedReason === PII_ERASED_SENTINEL ? "" : storedReason;
          return {
            id: hold.id,
            heldTenantId: hold.heldTenantId,
            channel: hold.channel,
            notificationType: hold.notificationType,
            reason,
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
            reasonText: [reason, setterNames.get(hold.setByUserId ?? "")]
              .filter((part) => part !== undefined && part !== "")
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
