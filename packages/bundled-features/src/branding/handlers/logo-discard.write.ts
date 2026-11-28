import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { purgeFileRef } from "@cosmicdrift/kumiko-framework/files";
import * as z from "zod";

export const logoDiscardWrite = defineWriteHandler({
  name: "logo-discard",
  schema: z.object({ fileRefId: z.uuid() }),
  access: { roles: access.system },
  agent: { expose: false, risk: "high" },
  description:
    "Internal: removes a logo file reference the logo route has just stored, together with its stored bytes.",
  handler: async (event, ctx) => {
    const outcome = await purgeFileRef(
      { db: ctx.db, user: event.user, files: ctx.services.files },
      event.payload.fileRefId,
    );
    return { isSuccess: true as const, data: { outcome: outcome.kind } };
  },
});
