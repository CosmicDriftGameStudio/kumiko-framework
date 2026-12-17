import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import type { PolicySetter } from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import {
  isPreparedPreference,
  lockedPolicyAbove,
  prepareMemberPreference,
} from "../member-preference-write.ts";
import { resolvePersonNames, setterOf } from "../member-settings-data.ts";
import {
  catalogEntryOf,
  categoryPreferenceType,
  overridesOptOut,
} from "../notification-catalog.ts";
import { currentNotificationType } from "../notification-type-aliases.ts";
import { setPreferenceEnabled } from "../set-preference-enabled.ts";
import { type RestorePlan, unsubscribeCategory } from "../unsubscribe-category.ts";

function answerOf(
  status: "unsubscribed" | "locked",
  lockedBy: PolicySetter | null,
  restore: RestorePlan | null = null,
) {
  return { isSuccess: true as const, data: { status, lockedBy, restore } };
}

export const unsubscribeUserWrite = defineWriteHandler({
  name: "unsubscribeUser",
  schema: z.object({
    userId: z.string().min(1),
    notificationType: z.string().min(1),
    channel: z.string().min(1),
  }),
  access: { roles: access.systemAdmin },
  // Only reachable via createUnsubscribeRoutes' POST dispatchSystemWrite, once
  // verify() has already proven the user-token signature — not a surface for
  // the agent tool-picker to offer a user directly.
  agent: { expose: false },
  description:
    "Disables a notification and channel combination for the userId carried in a verified unsubscribe token, the whole topic (category) when the notification has a catalog entry, answering what to restore on undo, unless a locked team default of the tenant keeps it on (answered as status locked, nothing written); dispatched by the signed unsubscribe route, not meant for UI callers.",
  handler: async (event, ctx) => {
    if (!ctx.systemDb) {
      throw new InternalError({
        message: "unsubscribeUser: ctx.systemDb missing on a system-scoped handler",
      });
    }
    const { tenantId } = event.user;
    const current = currentNotificationType(ctx.registry, event.payload.notificationType);
    const entry = catalogEntryOf(ctx.registry, current);
    // The link was approved for the whole topic, so a notification of the catalog switches its
    // category off; the rest keeps the single-notification row.
    const topic = entry !== undefined && !overridesOptOut(entry) ? entry : undefined;
    const prepared = prepareMemberPreference(ctx.registry, {
      ...event.payload,
      notificationType:
        topic === undefined
          ? event.payload.notificationType
          : categoryPreferenceType(topic.category),
      mode: "never",
    });
    if (!isPreparedPreference(prepared)) return prepared;
    const db = ctx.systemDb.scopedTo(tenantId);
    // A locked default is a floor: writing "never" would only store a choice the gate ignores.
    const lock = await lockedPolicyAbove(db, ctx.registry, tenantId, prepared);
    if (lock !== undefined) {
      const lockedBy: PolicySetter = setterOf(
        await resolvePersonNames(db, [lock.setByUserId]),
        lock.setByUserId,
      );
      return answerOf("locked", lockedBy);
    }
    if (topic !== undefined) {
      const outcome = await unsubscribeCategory({
        db,
        registry: ctx.registry,
        actor: event.user,
        tenantId,
        userId: event.payload.userId,
        entry: topic,
        notificationType: current,
        channel: event.payload.channel,
      });
      if ("isSuccess" in outcome) return outcome;
      return answerOf("unsubscribed", null, outcome.restore);
    }
    const result = await setPreferenceEnabled("unsubscribeUser", event, ctx, false);
    if (!result.isSuccess) return result;
    return answerOf("unsubscribed", null);
  },
});
