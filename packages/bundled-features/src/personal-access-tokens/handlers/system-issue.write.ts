import { insertOne } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { encryptForDirectWrite, unprocessable } from "../../shared/index.ts";
import { resolveLiveTenantRoles } from "../../tenant/index.ts";
import { mintPatToken } from "../hash.ts";
import {
  isMcpOffForTenant,
  mcpLifetimeSecondsFailure,
  mcpNotEnabled,
  mcpTokenCapFailure,
} from "../mcp-token-rules.ts";
import {
  PAT_ISSUED_EVENT_QN,
  PAT_TOKEN_AGGREGATE_TYPE,
  patIssuedSchema,
} from "../pat-system-events.ts";
import { apiTokenEntity, apiTokenTable } from "../schema/api-token.ts";
import { patSystemIssuePayloadSchema } from "../system-schemas.ts";
import {
  API_TOKEN_ENTITY_NAME,
  API_TOKEN_SOURCE,
  PatErrors,
  type PatKind,
} from "../web/constants.ts";
import { isGrantInCatalog, type PatScopeConfig } from "../web/scopes.ts";

// For another feature's server-side code: mints an MCP token for a member of the tenant the call
// runs in. The same rules as the create form apply (tenant membership, scope catalog, lifetime
// cap, active-token cap), minus the fresh sign-in, which the caller's own flow has to prove.
export function createPatSystemIssueHandler(opts: {
  readonly kinds: readonly PatKind[];
  readonly scopes: PatScopeConfig;
}) {
  return defineWriteHandler({
    name: "system-issue",
    schema: patSystemIssuePayloadSchema,
    access: { roles: [SYSTEM_ROLE] },
    dispatchOnly: true,
    agent: { expose: false },
    description:
      "Mints an MCP token for a member of the tenant on behalf of server-side code such as an authorization server and returns the plaintext once; not reachable over HTTP.",
    handler: async (event, ctx) => {
      if (!opts.kinds.includes("mcp")) {
        return writeFailure(
          new UnprocessableError(PatErrors.kindNotAllowed, {
            i18nKey: "pat.errors.kindNotAllowed",
            details: { kind: "mcp", allowedKinds: opts.kinds },
          }),
        );
      }
      const { userId, scopes, ttlSeconds, label } = event.payload;
      const tenantId = event.user.tenantId;
      if (await isMcpOffForTenant(ctx)) return mcpNotEnabled();
      const unknownScope = scopes.find((grant) => !isGrantInCatalog(opts.scopes, grant));
      if (unknownScope !== undefined) {
        return unprocessable(PatErrors.unknownScope, "pat.errors.unknownScope", {
          scope: unknownScope,
        });
      }
      const lifetimeFailure = await mcpLifetimeSecondsFailure(ctx.config, ttlSeconds);
      if (lifetimeFailure !== null) return lifetimeFailure;
      const member = await resolveLiveTenantRoles(ctx.db, userId, tenantId);
      if (member.kind !== "active") {
        return unprocessable(PatErrors.notAMember, "pat.errors.notAMember");
      }
      const capFailure = await mcpTokenCapFailure(ctx, { id: userId, tenantId });
      if (capFailure !== null) return capFailure;

      const { raw, hash, prefix } = mintPatToken("mcp");
      const now = Temporal.Now.instant();
      const expiresAt = now.add({ seconds: ttlSeconds });
      const tokenId = generateId();
      const row = await encryptForDirectWrite(
        apiTokenEntity,
        API_TOKEN_ENTITY_NAME,
        {
          id: tokenId,
          userId,
          tenantId,
          name: label,
          tokenHash: hash,
          prefix,
          scopes: JSON.stringify(scopes),
          createdAt: now,
          kind: "mcp",
          expiresAt,
          revokedAt: null,
          lastUsedAt: null,
        },
        "pat:system-issue",
      );
      await insertOne(ctx.db, apiTokenTable, row);
      await ctx.events.unsafeAppend({
        aggregateId: tokenId,
        aggregateType: PAT_TOKEN_AGGREGATE_TYPE,
        type: PAT_ISSUED_EVENT_QN,
        payload: patIssuedSchema.parse({
          userId,
          tokenId,
          kind: "mcp",
          scopes,
          expiresAt: expiresAt.toString(),
        }),
        expectedVersion: 0,
      });
      await ctx.services.liveSources?.changed(API_TOKEN_SOURCE);
      return {
        isSuccess: true as const,
        data: { tokenId, rawToken: raw, expiresAt: expiresAt.toString() },
      };
    },
  });
}
