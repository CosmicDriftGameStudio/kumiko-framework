import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { PASSKEY_GLOBAL_ROWS_REASON } from "../credential-revoke-reason.ts";
import { listOwnPasskeyRows } from "../db/queries.ts";

// Reached only through the adminResetCleanup extension: the member's passkeys are global rows that a
// tenant admin's own transaction cannot see. System-only access keeps it off the HTTP surface.
export const adminResetCountQuery = defineQueryHandler({
  name: "admin-reset-count",
  systemScope: true,
  schema: z.object({ userId: z.string().min(1) }),
  access: { roles: access.system },
  agent: { expose: false },
  handler: async (query, ctx) => {
    const rows = await listOwnPasskeyRows(
      ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
      query.payload.userId,
    );
    return { count: rows.length };
  },
});
