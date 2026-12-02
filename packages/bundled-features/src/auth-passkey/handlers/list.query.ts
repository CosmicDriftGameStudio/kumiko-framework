import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { decryptStoredPii, KMS_POOL_CONCURRENCY } from "../../shared/index.ts";
import { PASSKEY_GLOBAL_ROWS_REASON } from "../credential-revoke-reason.ts";
import { listOwnPasskeyRows } from "../db/queries.ts";
import { decodeTransports } from "../schema/user-passkey.ts";

export const listPasskeysQuery = defineQueryHandler({
  name: "user-passkey:list",
  systemScope: true,
  // The name is not a standard <feature>:query:<entity>:<verb> type, so without this the list never
  // reloads when the add panel registers a passkey.
  liveEntities: ["user-passkey"],
  schema: z.object({}),
  outputSchema: z.object({
    rows: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        backedUp: z.boolean(),
        transports: z.array(z.string()),
        createdAt: z.unknown(),
        lastUsedAt: z.unknown(),
      }),
    ),
  }),
  access: {
    openToAll: {
      reason:
        "each signed-in user lists only their own passkeys; the query filters " +
        "userPasskeyTable by the caller's own id",
    },
  },
  description:
    "Lists the calling user's registered passkeys with device name, backup state, transports and last use, never the public key or credential id.",
  handler: async (query, ctx) => {
    const rows = await listOwnPasskeyRows(
      ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
      query.user.id,
    );
    const decrypted = await mapWithConcurrency(rows, KMS_POOL_CONCURRENCY, async (row) => ({
      id: row.id,
      name: await decryptStoredPii(row.name, "name", "passkey:list"),
      backedUp: row.backedUp,
      transports: decodeTransports(row.transports),
      createdAt: row.insertedAt,
      lastUsedAt: row.lastUsedAt,
    }));
    return { rows: decrypted };
  },
});
