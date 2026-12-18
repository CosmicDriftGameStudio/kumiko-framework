import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { DELIVERY_MODES } from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { EMAIL_CHANNEL_NAME } from "../constants.ts";
import {
  entriesOfCategory,
  isChannelAllowedByCatalog,
  supportsCollected,
  supportsWhenUnread,
} from "../notification-catalog.ts";
import { upsertPolicy } from "../upsert-policy.ts";
import { DeliveryErrors } from "../web/public-names.ts";

export const createSetPolicyWrite = (collectedHours: readonly number[]) =>
  defineWriteHandler({
    name: "setPolicy",
    schema: z.object({
      category: z.string().min(1),
      channel: z.string().min(1),
      // null removes the default, so every person's own choice or the catalog applies again.
      mode: z.enum(DELIVERY_MODES).nullable(),
      locked: z.boolean().default(false),
    }),
    access: { roles: access.admin },
    description:
      "Sets or clears the team default delivery mode for one notification category on the email channel of the caller's tenant, optionally locked as a floor under each member's own choice; use it when the owner decides how a kind of message reaches the team.",
    systemScope: true,
    handler: async (event, ctx) => {
      const { category, channel, mode, locked } = event.payload;
      const { id: userId, tenantId } = event.user;

      const entries = entriesOfCategory(ctx.registry, category);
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
      if (mode === "when-unread" && !entries.every((entry) => supportsWhenUnread(entry, channel))) {
        return unprocessable(
          DeliveryErrors.whenUnreadNotPossible,
          "delivery.errors.whenUnreadNotPossible",
        );
      }
      if (
        mode === "collected" &&
        !entries.every((entry) => supportsCollected(entry, channel, collectedHours))
      ) {
        return unprocessable(
          DeliveryErrors.collectedNotPossible,
          "delivery.errors.collectedNotPossible",
        );
      }

      const result = await upsertPolicy(ctx.systemDb.scopedTo(tenantId), event.user, {
        tenantId,
        category,
        channel,
        mode,
        locked: mode === null ? false : locked,
        setByUserId: mode === null ? null : userId,
      });
      if (!result.isSuccess) return result;
      return { isSuccess: true, data: { category, channel, mode, locked: result.data.locked } };
    },
  });
