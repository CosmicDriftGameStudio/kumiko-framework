import { fetchOne, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { isExpiredAt } from "../expiry.ts";
import { mintPatToken } from "../hash.ts";
import { mcpLifetimeSecondsFailure } from "../mcp-token-rules.ts";
import { appendRevokedEventsInHandler, type RevokedRow } from "../revoked-token-events.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import { API_TOKEN_SOURCE, PAT_MAX_EXPIRES_IN_DAYS, PatErrors } from "../web/constants.ts";

const MAX_TTL_SECONDS = PAT_MAX_EXPIRES_IN_DAYS * 86_400;

// Rotates the secret of a live MCP token in place: the row (and so the member's list entry) stays,
// the old plaintext stops working at once, and the lifetime starts over. Appends the pat-revoked
// event, so a stream opened with the old secret ends like after a revoke.
export const systemRekeyPatWrite = defineWriteHandler({
  name: "system-rekey",
  schema: z.object({
    tokenId: z.uuid(),
    ttlSeconds: z.number().int().positive().max(MAX_TTL_SECONDS),
  }),
  access: { roles: [SYSTEM_ROLE] },
  dispatchOnly: true,
  agent: { expose: false },
  description:
    "Replaces the secret of an active MCP token of the tenant for server-side code such as an authorization server, invalidates the old secret at once and returns the new plaintext once; not reachable over HTTP.",
  handler: async (event, ctx) => {
    const { tokenId, ttlSeconds } = event.payload;
    const row = await fetchOne<{
      id: string;
      userId: string;
      kind: string;
      revokedAt: unknown;
      expiresAt: { epochMilliseconds: number } | null;
    }>(ctx.db, apiTokenTable, { id: tokenId, tenantId: event.user.tenantId });
    if (row?.kind !== "mcp" || row.revokedAt !== null || isExpiredAt(row.expiresAt)) {
      return unprocessable(PatErrors.tokenNotActive, "pat.errors.tokenNotActive");
    }
    const lifetimeFailure = await mcpLifetimeSecondsFailure(ctx.config, ttlSeconds);
    if (lifetimeFailure !== null) return lifetimeFailure;

    const { raw, hash, prefix } = mintPatToken("mcp");
    const expiresAt = Temporal.Now.instant().add({ seconds: ttlSeconds });
    const updated = await updateMany<RevokedRow>(
      ctx.db,
      apiTokenTable,
      { tokenHash: hash, prefix, expiresAt, lastUsedAt: null },
      { id: tokenId, tenantId: event.user.tenantId, revokedAt: null },
    );
    if (updated.length === 0) {
      return unprocessable(PatErrors.tokenNotActive, "pat.errors.tokenNotActive");
    }
    await appendRevokedEventsInHandler(ctx.events, updated);
    await ctx.services.liveSources?.changed(API_TOKEN_SOURCE);
    return { isSuccess: true as const, data: { rawToken: raw, expiresAt: expiresAt.toString() } };
  },
});
