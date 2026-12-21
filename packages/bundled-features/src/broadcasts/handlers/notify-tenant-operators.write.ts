import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { inAppTarget } from "../../channel-in-app/index.ts";
import { BroadcastNotifications, BroadcastScreens, broadcastScreenQn } from "../constants.ts";

import { hidden } from "./shared.ts";

export const operatorNoticeSchema = z.object({
  kind: z.enum(["approvalRequested", "rejected"]),
  broadcastId: z.string().uuid(),
  to: z.array(z.string()),
  idempotencyKey: z.string(),
  subject: z.string(),
  note: z.string().optional(),
});

// A notification is filed in the tenant of whoever raises it, so this is dispatched once per tenant.
export const notifyTenantOperatorsWrite = defineWriteHandler({
  name: "notify-tenant-operators",
  schema: operatorNoticeSchema,
  access: { roles: access.system },
  agent: hidden,
  description: "Files a broadcast notice in this tenant's inbox of the given operators.",
  handler: async (event, ctx) => {
    const { kind, broadcastId, to, idempotencyKey, subject, note } = event.payload;
    await ctx.notify?.(BroadcastNotifications[kind], {
      to,
      idempotencyKey,
      data: {
        subject,
        ...(note !== undefined && { note }),
        target: inAppTarget(broadcastScreenQn(BroadcastScreens.detail), broadcastId),
      },
    });
    return { isSuccess: true, data: {} };
  },
});
