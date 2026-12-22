import {
  access,
  defineWriteHandler,
  type NotificationCatalogEntry,
  type Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import { DELIVERY_MODES, type DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { collectedMailHoursOf } from "../collected-mail-hours.ts";
import { EMAIL_CHANNEL_NAME } from "../constants.ts";
import {
  entriesOfCategory,
  isChannelAllowedByCatalog,
  isMemberEntry,
  supportsCollected,
} from "../notification-catalog.ts";
import { canWaitForRead } from "../notification-settings-view.ts";
import { roleCountsOfTenant } from "../team-roles.ts";
import { upsertPolicy } from "../upsert-policy.ts";
import { DeliveryErrors } from "../web/public-names.ts";

function modeProblemOf(
  registry: Registry,
  mode: DeliveryMode | null,
  entries: readonly NotificationCatalogEntry[],
  channel: string,
  collectedHours: ReturnType<typeof collectedMailHoursOf>,
): "whenUnreadNotPossible" | "collectedNotPossible" | undefined {
  if (
    mode === "when-unread" &&
    !entries.every((entry) => canWaitForRead(registry, entry, channel))
  ) {
    return "whenUnreadNotPossible";
  }
  const collects = (entry: NotificationCatalogEntry) =>
    supportsCollected(entry, channel, collectedHours);
  if (mode === "collected" && !entries.every(collects)) return "collectedNotPossible";
  return undefined;
}

export const setPolicyWrite = defineWriteHandler({
  name: "setPolicy",
  schema: z.object({
    category: z.string().min(1),
    channel: z.string().min(1),
    // null removes the default, so every person's own choice or the catalog applies again.
    mode: z.enum(DELIVERY_MODES).nullable(),
    locked: z.boolean().default(false),
    // Left out or empty: the default for everyone. Otherwise only for people holding this role.
    role: z.string().max(100).default(""),
  }),
  access: { roles: access.admin },
  description:
    "Sets or clears the team default delivery mode for one notification category on the email channel of the caller's tenant, optionally locked as a floor under each member's own choice; use it when the owner decides how a kind of message reaches the team.",
  systemScope: true,
  handler: async (event, ctx) => {
    const collectedHours = collectedMailHoursOf(ctx.registry);
    const { category, channel, mode, locked, role } = event.payload;
    const { id: userId, tenantId } = event.user;

    const entries = entriesOfCategory(ctx.registry, category).filter(isMemberEntry);
    if (entries.length === 0) {
      return unprocessable(DeliveryErrors.unknownCategory, "delivery.errors.unknownCategory", {
        category,
      });
    }
    if (entries.some((entry) => entry.kind !== "notice" && entry.kind !== "alarm")) {
      return unprocessable(
        DeliveryErrors.policyKindNotAllowed,
        "delivery.errors.policyKindNotAllowed",
        { category },
      );
    }
    if (channel !== EMAIL_CHANNEL_NAME) {
      return unprocessable(
        DeliveryErrors.policyChannelNotAllowed,
        "delivery.errors.policyChannelNotAllowed",
        { channel },
      );
    }
    if (!entries.some((entry) => isChannelAllowedByCatalog(entry, channel))) {
      return unprocessable(
        DeliveryErrors.policyChannelNotAllowed,
        "delivery.errors.policyChannelNotAllowed",
        { channel },
      );
    }
    const modeProblem = modeProblemOf(
      ctx.registry,
      mode,
      // A notification that never uses this channel has no say in how the channel sends.
      entries.filter((entry) => isChannelAllowedByCatalog(entry, channel)),
      channel,
      collectedHours,
    );
    if (modeProblem !== undefined) {
      return unprocessable(DeliveryErrors[modeProblem], `delivery.errors.${modeProblem}`);
    }

    const db = ctx.systemDb.scopedTo(tenantId);
    if (mode !== null && role !== "" && !(await roleCountsOfTenant(db, tenantId)).has(role)) {
      return unprocessable(DeliveryErrors.unknownRole, "delivery.errors.unknownRole", { role });
    }

    const result = await upsertPolicy(db, event.user, {
      tenantId,
      role,
      category,
      channel,
      mode,
      locked: mode === null ? false : locked,
      setByUserId: mode === null ? null : userId,
    });
    if (!result.isSuccess) return result;
    return {
      isSuccess: true,
      data: { category, channel, mode, locked: result.data.locked, role },
    };
  },
});
