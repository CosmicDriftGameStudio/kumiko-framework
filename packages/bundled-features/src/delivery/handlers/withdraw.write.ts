import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { IN_APP_NOTIFICATION_RESOLVED_EVENT } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import * as z from "zod";
import { collectChannels } from "../delivery-channels.ts";
import {
  assertNotBroadcastSubjectKey,
  recordWithdrawal,
  subjectKeySchema,
} from "../delivery-withdrawal.ts";

export const withdrawWrite = defineWriteHandler({
  name: "withdraw",
  schema: z.object({ subjectKey: subjectKeySchema }),
  access: { roles: [SYSTEM_ROLE] },
  agent: { expose: false },
  description:
    "Withdraws the occasion a notification named with subjectKey in the tenant it runs in: messages still waiting are not sent, in-app messages show as resolved and no longer count as unread. Run it through writeAs with the system user when the occasion falls away; not meant for UI callers.",
  systemScope: true,
  handler: async (event, ctx) => {
    const { subjectKey } = event.payload;
    assertNotBroadcastSubjectKey(subjectKey);
    const { tenantId } = event.user;
    const db = ctx.systemDb.scopedTo(tenantId);
    const recorded = await recordWithdrawal(db, tenantId, subjectKey);
    if (!recorded.isSuccess) return recorded;
    const changedUsers = new Set<string>();
    for (const channel of collectChannels(ctx.registry)) {
      for (const userId of (await channel.withdraw?.(db, { tenantId, subjectKey })) ?? []) {
        changedUsers.add(userId);
      }
    }
    // Sent after the commit, a failed push is only logged: the withdrawal stands either way.
    if (changedUsers.size > 0) {
      await ctx.services.userLiveSignals?.push([...changedUsers], {
        type: IN_APP_NOTIFICATION_RESOLVED_EVENT,
      });
    }
    return { isSuccess: true, data: { subjectKey } };
  },
});
