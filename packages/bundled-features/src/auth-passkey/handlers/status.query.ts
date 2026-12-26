import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { PASSKEY_GLOBAL_ROWS_REASON } from "../credential-revoke-reason.ts";
import { listOwnPasskeyRows } from "../db/queries.ts";

export const passkeyStatusQuery = defineQueryHandler({
  name: "user-passkey:status",
  systemScope: true,
  schema: z.object({}),
  outputSchema: z.object({ enabled: z.boolean() }),
  access: {
    openToAll: {
      reason: "each signed-in user asks only whether they themselves have a passkey",
    },
  },
  description: "Tells whether the calling user has registered at least one passkey.",
  handler: async (query, ctx) => {
    const rows = await listOwnPasskeyRows(
      ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
      query.user.id,
    );
    return { enabled: rows.length > 0 };
  },
});
