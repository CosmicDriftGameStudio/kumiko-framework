import { insertOne } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  encryptForDirectWrite,
  freshSignInFailure,
  refuseTokenSession,
  unprocessable,
} from "../../shared/index.ts";
import { mintPatToken } from "../hash.ts";
import { defaultLifetimeDays } from "../lifetime.ts";
import {
  isMcpOffForTenant,
  mcpLifetimeDays,
  mcpNotEnabled,
  mcpTokenCapFailure,
} from "../mcp-token-rules.ts";
import type { PatCreateScreenOptions } from "../options.ts";
import { apiTokenEntity, apiTokenTable } from "../schema/api-token.ts";
import {
  API_TOKEN_ENTITY_NAME,
  API_TOKEN_SOURCE,
  MCP_PATH,
  PAT_DEFAULT_KINDS,
  PAT_KINDS,
  PAT_MAX_EXPIRES_IN_DAYS,
  PatErrors,
  type PatKind,
} from "../web/constants.ts";

export type CreatePatOptions = {
  /** Kinds the app allows; the first is the default. Default only `api`. */
  readonly kinds?: readonly PatKind[];
  readonly apiOrigin?: PatCreateScreenOptions["apiOrigin"];
};

function kindNotAllowed(kind: PatKind, allowedKinds: readonly PatKind[]) {
  return unprocessable(PatErrors.kindNotAllowed, "pat.errors.kindNotAllowed", {
    kind,
    allowedKinds,
  });
}

// Mint a PAT for the calling user in their active tenant. The plaintext token
// is returned ONCE (data.token) and never again, only the hash is stored.
// `scopes` are granted scope names; unknown names simply grant nothing at
// resolve time (fail-closed), so no cross-check against the app config here.
//
// A long-lived bearer credential needs a sign-in from the last few minutes, so a
// stolen or leaked session cookie is not enough; the client signs in again on refusal.
export function createPatCreateHandler(opts: CreatePatOptions = {}) {
  const kinds = opts.kinds ?? PAT_DEFAULT_KINDS;
  return defineWriteHandler({
    name: "create",
    returnsSecret: true,
    schema: z.object({
      name: z.string().min(1).max(120),
      scopes: z.array(z.string().min(1)).min(1),
      kind: z.enum(PAT_KINDS).optional(),
      expiresInDays: z.number().int().positive().max(PAT_MAX_EXPIRES_IN_DAYS).optional(),
    }),
    rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
    access: {
      openToAll: {
        reason:
          "each user who signed in within the last five minutes may mint a personal access token " +
          "for their own account only",
      },
    },
    description:
      "Mints a personal access token for the calling user when they signed in within the last five minutes (otherwise it asks them to sign in again) and returns the plaintext token exactly once; use it when a user needs a long-lived API credential.",
    // Returns the plaintext token once; an agent turn would archive it in the
    // LLM transcript, where it stays valid until revoked.
    agent: { expose: false },
    handler: async (event, ctx) => {
      refuseTokenSession(event.user);
      // Every refusal that no new sign-in can fix comes before the freshness check.
      const kind = event.payload.kind ?? kinds[0] ?? "api";
      if (!kinds.includes(kind)) return kindNotAllowed(kind, kinds);
      if (kind === "mcp" && (await isMcpOffForTenant(ctx))) return mcpNotEnabled();
      const lifetime =
        kind === "mcp"
          ? await mcpLifetimeDays(ctx.config, event.payload.expiresInDays)
          : (event.payload.expiresInDays ?? (await defaultLifetimeDays(kind, ctx.config)));
      if (typeof lifetime !== "number") return lifetime;
      const expiresInDays = lifetime;

      if (kind === "mcp") {
        const capFailure = await mcpTokenCapFailure(ctx, event.user);
        if (capFailure !== null) return capFailure;
      }

      const stale = freshSignInFailure(event.user);
      if (stale !== null) return stale;

      // Resolved before the insert: a failing resolver must not leave a token nobody has seen.
      const apiOrigin = await opts.apiOrigin?.({ db: ctx.db, tenantId: event.user.tenantId });

      const { raw, hash, prefix } = mintPatToken(kind);
      const now = Temporal.Now.instant();
      const expiresAt = now.add({ hours: 24 * expiresInDays });
      const id = generateId();
      const row = await encryptForDirectWrite(
        apiTokenEntity,
        API_TOKEN_ENTITY_NAME,
        {
          id,
          userId: event.user.id,
          tenantId: event.user.tenantId,
          name: event.payload.name,
          tokenHash: hash,
          prefix,
          scopes: JSON.stringify(event.payload.scopes),
          createdAt: now,
          kind,
          expiresAt,
          revokedAt: null,
          lastUsedAt: null,
        },
        "pat:create",
      );
      await insertOne(ctx.db, apiTokenTable, row);
      await ctx.services.liveSources?.changed(API_TOKEN_SOURCE);
      return {
        isSuccess: true,
        data: {
          id,
          token: raw,
          prefix,
          expiresAt: expiresAt.toString(),
          ...(kind === "mcp" && { mcpPath: MCP_PATH }),
          ...(apiOrigin !== undefined && { apiOrigin }),
        },
      };
    },
  });
}
