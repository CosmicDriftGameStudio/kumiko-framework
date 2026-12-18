import { DeliveryHandlers } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createSystemUser, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

export const noticeResolveWrite = defineWriteHandler({
  name: "notice:resolve",
  schema: z.object({ subjectKey: z.string().min(1) }),
  access: {
    openToAll: {
      reason:
        "demo app: any signed-in user may mark a notice as done; the walkthrough uses it for the resolved row in the bell",
    },
  },
  systemScope: true,
  handler: async (event, ctx) => {
    const withdrawn = await ctx.dispatch.writeAs(
      createSystemUser(event.user.tenantId),
      DeliveryHandlers.withdraw,
      { subjectKey: event.payload.subjectKey },
    );
    if (!withdrawn.isSuccess) return withdrawn;
    return { isSuccess: true, data: {} };
  },
});
