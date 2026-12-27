import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { EXTERNAL_IDENTITY_GLOBAL_ROWS_REASON } from "../constants.ts";
import { externalIdentityTable } from "../schema/external-identity.ts";

export const listExternalIdentitiesQuery = defineQueryHandler({
  name: "external-identity:list",
  systemScope: true,
  schema: z.object({}),
  outputSchema: z.object({
    rows: z.array(
      z.object({
        id: z.string(),
        provider: z.string(),
        createdAt: z.unknown(),
        linkedWithoutFreshSignIn: z.boolean(),
      }),
    ),
  }),
  access: {
    openToAll: {
      reason: "each signed-in user lists only their own identities; the query filters by their id",
    },
  },
  agent: { expose: false },
  description:
    "Lists the Apple and Google sign-ins of the calling user with provider, link date and whether it was linked without a fresh sign-in, never the provider's subject id.",
  handler: async (query, ctx) => {
    const rows = await ctx.systemDb
      .acknowledgeCrossTenant(EXTERNAL_IDENTITY_GLOBAL_ROWS_REASON)
      .global(externalIdentityTable)
      .selectMany<{
        id: string;
        provider: string;
        insertedAt: unknown;
        linkedWithoutFreshSignIn: boolean;
      }>({ userId: query.user.id });
    return {
      rows: rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        createdAt: row.insertedAt,
        linkedWithoutFreshSignIn: row.linkedWithoutFreshSignIn,
      })),
    };
  },
});
