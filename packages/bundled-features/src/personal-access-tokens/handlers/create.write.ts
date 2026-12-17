import { MCP_FEATURE_NAME } from "@cosmicdrift/kumiko-framework/api";
import { insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { AUDIT_FEATURE } from "../../audit/index.ts";
import {
  encryptForDirectWrite,
  freshSignInFailure,
  refuseTokenSession,
  unprocessable,
} from "../../shared/index.ts";
import { isExpiredAt } from "../expiry.ts";
import { mintPatToken } from "../hash.ts";
import { defaultLifetimeDays, mcpMaxDays, type PatConfigReader } from "../lifetime.ts";
import { apiTokenEntity, apiTokenTable } from "../schema/api-token.ts";
import {
  API_TOKEN_ENTITY_NAME,
  API_TOKEN_SOURCE,
  DEFAULT_MCP_TOKENS_PER_USER,
  MCP_PATH,
  MCP_TOKENS_PER_USER_KEY,
  PAT_DEFAULT_KINDS,
  PAT_KINDS,
  PAT_MAX_EXPIRES_IN_DAYS,
  PatErrors,
  type PatKind,
} from "../web/constants.ts";

export type CreatePatOptions = {
  /** Kinds the app allows; the first is the default. Default only `api`. */
  readonly kinds?: readonly PatKind[];
};

function kindNotAllowed(kind: PatKind, allowedKinds: readonly PatKind[]) {
  return writeFailure(
    new UnprocessableError(PatErrors.kindNotAllowed, {
      i18nKey: "pat.errors.kindNotAllowed",
      details: { kind, allowedKinds },
    }),
  );
}

function mcpNotEnabled() {
  return unprocessable(PatErrors.mcpNotEnabled, "pat.errors.mcpNotEnabled");
}

// The route also refuses a tenant without audit, so both must be on. Boot guarantees that mcp-server is mounted.
async function isMcpOffForTenant(ctx: Pick<HandlerContext, "hasFeature">) {
  return !((await ctx.hasFeature(MCP_FEATURE_NAME)) && (await ctx.hasFeature(AUDIT_FEATURE)));
}

// Runs in the write's transaction: count and insert share one lock per user, so parallel creates cannot both pass the cap.
async function mcpTokenCapFailure(
  ctx: Pick<HandlerContext, "db" | "config">,
  user: SessionUser,
): Promise<WriteFailure | null> {
  await ctx.db.advisoryXactLock(MCP_TOKEN_CAP_LOCK_NAMESPACE, user.id);
  const configuredLimit = await ctx.config?.(MCP_TOKENS_PER_USER_KEY);
  const maxTokens =
    typeof configuredLimit === "number" ? configuredLimit : DEFAULT_MCP_TOKENS_PER_USER;
  const own = await selectMany<{ expiresAt: { epochMilliseconds: number } | null }>(
    ctx.db,
    apiTokenTable,
    { userId: user.id, tenantId: user.tenantId, kind: "mcp", revokedAt: null },
  );
  const active = own.filter((row) => !isExpiredAt(row.expiresAt)).length;
  if (active < maxTokens) return null;
  return writeFailure(
    new UnprocessableError(PatErrors.mcpTokenLimitReached, {
      i18nKey: "pat.errors.mcpTokenLimitReached",
      i18nParams: { maxTokens },
      details: { maxTokens },
    }),
  );
}

// pg_advisory_xact_lock namespace (int4): 'pmcp' as ASCII, disjoint from the other fixed advisory-lock keys.
const MCP_TOKEN_CAP_LOCK_NAMESPACE = 0x706d6370;

// A sent lifetime above the configured MCP maximum is refused; an absent one is capped to it.
async function mcpLifetimeDays(
  config: PatConfigReader,
  requested: number | undefined,
): Promise<number | WriteFailure> {
  const maxDays = await mcpMaxDays(config);
  if (requested === undefined) return defaultLifetimeDays("mcp", config);
  if (requested <= maxDays) return requested;
  return writeFailure(
    new UnprocessableError(PatErrors.mcpLifetimeTooLong, {
      i18nKey: "pat.errors.mcpLifetimeTooLong",
      i18nParams: { maxDays },
      details: { maxDays },
    }),
  );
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
        },
      };
    },
  });
}
