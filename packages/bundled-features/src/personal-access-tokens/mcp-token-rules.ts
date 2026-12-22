import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import {
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { isMcpEnabledFor } from "../audit/index.ts";
import { unprocessable } from "../shared/index.ts";
import { isExpiredAt } from "./expiry.ts";
import { defaultLifetimeDays, mcpMaxDays, type PatConfigReader } from "./lifetime.ts";
import { apiTokenTable } from "./schema/api-token.ts";
import {
  DEFAULT_MCP_TOKENS_PER_USER,
  MCP_TOKENS_PER_USER_KEY,
  PAT_MAX_EXPIRES_IN_DAYS,
  PatErrors,
} from "./web/constants.ts";

// Rules every MCP token shares, whoever mints it: a member in the create form or a server-side
// caller through the system handlers.

export function mcpNotEnabled(): WriteFailure {
  return unprocessable(PatErrors.mcpNotEnabled, "pat.errors.mcpNotEnabled");
}

// Boot guarantees that mcp-server is mounted.
export async function isMcpOffForTenant(ctx: Pick<HandlerContext, "hasFeature">) {
  return !(await isMcpEnabledFor((feature) => ctx.hasFeature(feature)));
}

// pg_advisory_xact_lock namespace (int4): 'pmcp' as ASCII, disjoint from the other fixed advisory-lock keys.
const MCP_TOKEN_CAP_LOCK_NAMESPACE = 0x706d6370;

type TokenOwner = { readonly id: string; readonly tenantId: string };

// Only active tokens count: a revoked or expired one frees its slot.
export async function mcpTokenSlots(
  ctx: Pick<HandlerContext, "db" | "config">,
  owner: TokenOwner,
): Promise<{ readonly isFull: boolean; readonly maxTokens: number }> {
  const configuredLimit = await ctx.config?.(MCP_TOKENS_PER_USER_KEY);
  const maxTokens =
    typeof configuredLimit === "number" ? configuredLimit : DEFAULT_MCP_TOKENS_PER_USER;
  const own = await selectMany<{ expiresAt: { epochMilliseconds: number } | null }>(
    ctx.db,
    apiTokenTable,
    { userId: owner.id, tenantId: owner.tenantId, kind: "mcp", revokedAt: null },
  );
  const active = own.filter((row) => !isExpiredAt(row.expiresAt)).length;
  return { isFull: active >= maxTokens, maxTokens };
}

// Runs in the write's transaction: count and insert share one lock per user, so parallel creates cannot both pass the cap.
export async function mcpTokenCapFailure(
  ctx: Pick<HandlerContext, "db" | "config">,
  owner: TokenOwner,
): Promise<WriteFailure | null> {
  await ctx.db.advisoryXactLock(MCP_TOKEN_CAP_LOCK_NAMESPACE, owner.id);
  const { isFull, maxTokens } = await mcpTokenSlots(ctx, owner);
  if (!isFull) return null;
  return writeFailure(
    new UnprocessableError(PatErrors.mcpTokenLimitReached, {
      i18nKey: "pat.errors.mcpTokenLimitReached",
      i18nParams: { maxTokens },
      details: { maxTokens },
    }),
  );
}

function mcpLifetimeTooLong(maxDays: number): WriteFailure {
  return writeFailure(
    new UnprocessableError(PatErrors.mcpLifetimeTooLong, {
      i18nKey: "pat.errors.mcpLifetimeTooLong",
      i18nParams: { maxDays },
      details: { maxDays },
    }),
  );
}

// A sent lifetime above the configured MCP maximum is refused; an absent one is capped to it.
export async function mcpLifetimeDays(
  config: PatConfigReader,
  requested: number | undefined,
): Promise<number | WriteFailure> {
  const maxDays = await mcpMaxDays(config);
  if (requested === undefined) return defaultLifetimeDays("mcp", config);
  if (requested <= maxDays) return requested;
  return mcpLifetimeTooLong(maxDays);
}

const SECONDS_PER_DAY = 86_400;

// Hard ceiling of any token lifetime in seconds; the configured mcpTokenMaxDays only narrows it.
export const MAX_TTL_SECONDS = PAT_MAX_EXPIRES_IN_DAYS * SECONDS_PER_DAY;

export async function mcpLifetimeSecondsFailure(
  config: PatConfigReader,
  ttlSeconds: number,
): Promise<WriteFailure | null> {
  const maxDays = await mcpMaxDays(config);
  return ttlSeconds <= maxDays * SECONDS_PER_DAY ? null : mcpLifetimeTooLong(maxDays);
}
