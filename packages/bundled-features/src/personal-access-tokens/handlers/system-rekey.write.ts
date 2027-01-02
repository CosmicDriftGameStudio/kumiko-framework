import { fetchOne, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { unprocessable } from "../../shared/index.ts";
import { resolveLiveTenantRoles } from "../../tenant/index.ts";
import { isExpiredAt } from "../expiry.ts";
import { mintPatToken } from "../hash.ts";
import {
  isMcpOffForTenant,
  mcpLifetimeSecondsFailure,
  mcpNotEnabled,
  mcpTokenCapFailure,
} from "../mcp-token-rules.ts";
import {
  PAT_REKEYED_EVENT_QN,
  PAT_TOKEN_AGGREGATE_TYPE,
  patRekeyedSchema,
} from "../pat-system-events.ts";
import type { RevokedRow } from "../revoked-token-events.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import { patSystemRekeyPayloadSchema } from "../system-schemas.ts";
import { API_TOKEN_SOURCE, PatErrors } from "../web/constants.ts";

// Rotates the secret of a not revoked MCP token (also an expired one) in place: the row (and so the member's list entry) stays,
// the old plaintext stops working at once, and the lifetime starts over. Appends the pat-rekeyed
// event, so a stream opened with the old secret ends like after a revoke. The member must still
// belong to the tenant and MCP must still be on, as for issue.
export const systemRekeyPatWrite = defineWriteHandler({
  name: "system-rekey",
  returnsSecret: true,
  schema: patSystemRekeyPayloadSchema,
  access: { roles: [SYSTEM_ROLE] },
  dispatchOnly: true,
  agent: { expose: false },
  description:
    "Replaces the secret of a not revoked MCP token of the tenant (an expired one too) for server-side code such as an authorization server, invalidates the old secret at once and returns the new plaintext once; not reachable over HTTP.",
  handler: async (event, ctx) => {
    const { tokenId, userId, ttlSeconds } = event.payload;
    const row = await fetchOne<{
      id: string;
      userId: string;
      tokenHash: string;
      kind: string;
      revokedAt: unknown;
      expiresAt: { epochMilliseconds: number } | null;
    }>(ctx.db, apiTokenTable, { id: tokenId, tenantId: event.user.tenantId });
    // An OAuth refresh usually arrives after the access token expired, so expired rows may be re-keyed.
    if (row?.kind !== "mcp" || row.userId !== userId || row.revokedAt !== null) {
      return unprocessable(PatErrors.tokenNotActive, "pat.errors.tokenNotActive");
    }
    if (await isMcpOffForTenant(ctx)) return mcpNotEnabled();
    const member = await resolveLiveTenantRoles(ctx.db, row.userId, event.user.tenantId);
    if (member.kind !== "active") {
      return unprocessable(PatErrors.notAMember, "pat.errors.notAMember");
    }
    // An expired token gave its slot back, so re-keying it takes one again.
    if (isExpiredAt(row.expiresAt)) {
      const capFailure = await mcpTokenCapFailure(ctx, {
        id: row.userId,
        tenantId: event.user.tenantId,
      });
      if (capFailure !== null) return capFailure;
    }
    const lifetimeFailure = await mcpLifetimeSecondsFailure(ctx.config, ttlSeconds);
    if (lifetimeFailure !== null) return lifetimeFailure;

    const { raw, hash, prefix } = mintPatToken("mcp");
    const expiresAt = Temporal.Now.instant().add({ seconds: ttlSeconds });
    const updated = await updateMany<RevokedRow>(
      ctx.db,
      apiTokenTable,
      { tokenHash: hash, prefix, expiresAt, lastUsedAt: null },
      // The old hash is the compare-and-swap: of two parallel rekeys only one still matches.
      {
        id: tokenId,
        userId,
        tenantId: event.user.tenantId,
        tokenHash: row.tokenHash,
        revokedAt: null,
      },
    );
    if (updated.length === 0) {
      return unprocessable(PatErrors.tokenNotActive, "pat.errors.tokenNotActive");
    }
    await ctx.events.unsafeAppend({
      aggregateId: tokenId,
      aggregateType: PAT_TOKEN_AGGREGATE_TYPE,
      type: PAT_REKEYED_EVENT_QN,
      payload: patRekeyedSchema.parse({ userId: row.userId, tokenIds: [tokenId] }),
      // Read after the row update above, whose lock serializes rekeys of one token.
      expectedVersion: await ctx.events.streamVersion(tokenId),
    });
    await ctx.services.liveSources?.changed(API_TOKEN_SOURCE);
    return { isSuccess: true as const, data: { rawToken: raw, expiresAt: expiresAt.toString() } };
  },
});
