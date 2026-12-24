import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { activeMemberTenantIds } from "../../tenant/index.ts";
import { catalogEntryOf } from "../notification-catalog.ts";
import { currentNotificationType } from "../notification-type-aliases.ts";
import { setPreferenceEnabled } from "../set-preference-enabled.ts";
import { restoreCategory } from "../unsubscribe-category.ts";
import { restorePlanSchema } from "../unsubscribe-restore-plan.ts";

export const resubscribeUserWrite = defineWriteHandler({
  name: "resubscribeUser",
  schema: z.object({
    userId: z.string().min(1),
    notificationType: z.string().min(1),
    channel: z.string().min(1),
    // Values from the signed undo token, never from the form: what the unsubscribe changed.
    restore: restorePlanSchema.optional(),
  }),
  access: { roles: access.systemAdmin },
  // Only reachable via createUnsubscribeRoutes' POST /resubscribe
  // dispatchSystemWrite, once verify() has already proven the user-token
  // signature — not a surface for the agent tool-picker to offer directly.
  agent: { expose: false },
  description:
    "Re-enables a notification and channel combination for the userId carried in a verified unsubscribe token; with a restore plan from the token it puts the topic and its single rows back to their earlier values; dispatched by the signed resubscribe route, not meant for UI callers.",
  handler: async (event, ctx) => {
    const { restore } = event.payload;
    const entry = catalogEntryOf(
      ctx.registry,
      currentNotificationType(ctx.registry, event.payload.notificationType),
    );
    if (restore === undefined || entry === undefined) {
      return setPreferenceEnabled("resubscribeUser", event, ctx, true);
    }
    if (!ctx.systemDb) {
      throw new InternalError({
        message: "resubscribeUser: ctx.systemDb missing on a system-scoped handler",
      });
    }
    const { tenantId } = event.user;
    const answer = {
      isSuccess: true,
      data: { notificationType: event.payload.notificationType, channel: event.payload.channel },
    } as const;
    // The token may be older than the membership: where the person has left, nothing is written.
    const memberOf = await activeMemberTenantIds(
      ctx.systemDb.scopedTo(tenantId),
      event.payload.userId,
    );
    if (!memberOf.has(tenantId)) return answer;
    const failure = await restoreCategory({
      db: ctx.systemDb.scopedTo(tenantId),
      actor: event.user,
      tenantId,
      userId: event.payload.userId,
      category: entry.category,
      channel: event.payload.channel,
      restore,
    });
    if (failure !== undefined) return failure;
    return answer;
  },
});
