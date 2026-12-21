import type { PatRejectReason } from "@cosmicdrift/kumiko-framework/api";
import {
  type DbRunner,
  executeRawQuery,
  selectMany,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type ConfigResolver,
  type Registry,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  emitMcpAuditWriteFailure,
  type ObservabilityProvider,
} from "@cosmicdrift/kumiko-framework/observability";
import { TENANT_TIMEZONE_CONFIG_KEY } from "@cosmicdrift/kumiko-framework/pipeline";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { SYSTEM_USER_ID } from "@cosmicdrift/kumiko-types/identifiers";
import type { Redis } from "ioredis";
import { configValuesTable } from "../config/index.ts";
import { accessLogTableMeta, appendAccessLogRow } from "./access-log.ts";
import { createTokenThrottle } from "./token-throttle.ts";
import {
  DEFAULT_MCP_ROW_BUDGET_PER_DAY,
  MCP_ROW_BUDGET_PER_DAY_KEY,
  TOKEN_ALERT_ACTION,
  TOKEN_ALERT_SUBJECT_TYPE,
  TOKEN_REJECTED_ACTION,
  TOKEN_REJECTION_ALERT_THRESHOLD,
  TOKEN_SUBJECT_TYPE,
  type TokenRejectionReason,
} from "./web/constants.ts";

export type TokenCallOutcome = "ok" | "error";

// Rows held back for one call before it runs. `settle` hands back what the call did not use and is
// idempotent, so the caller can put it in a `finally` and settle again on the normal path.
export type RowReservation = {
  readonly settle: (actualRows: number) => Promise<void>;
  /** Grows the hold to `totalRows` if the daily budget still has room; false leaves it unchanged. */
  readonly fits: (totalRows: number) => Promise<boolean>;
};

const DEFAULT_TIMEZONE = "Europe/Berlin";
// The counter outlives the tenant-timezone day by this much so a call that started before midnight can still settle.
const BUDGET_KEY_GRACE_SECONDS = 3600;
const UNKNOWN_SUBJECT = "unknown";
const ACTION_MAX = 64;
const ARG_KEYS_MAX = 200;
const SUBJECT_MAX = 128;

function clip(value: string, max: number): string {
  return value.length > 0 ? value.slice(0, max) : UNKNOWN_SUBJECT;
}

export type TokenAuditDeps = {
  readonly db: DbRunner | TenantDb;
  readonly redis: Redis;
  readonly meter: ObservabilityProvider["meter"];
  /** With it, `mcpRowBudgetPerDay` and the tenant timezone resolve like every other config read (app overrides included). */
  readonly config?: { readonly resolver: ConfigResolver; readonly registry: Registry };
};

const log = createFallbackLogger("token-audit");

// Reserves in one atomic step. A missing counter is only created when the caller brings the seed
// read from the access log; without a seed the script touches nothing and answers -1. A key that
// expires between a separate existence check and the reservation therefore cannot restart at 0.
const RESERVE_ROWS = `
if redis.call('exists', KEYS[1]) == 0 then
  if ARGV[1] == '' then return -1 end
  redis.call('set', KEYS[1], ARGV[1])
end
local used = redis.call('incrby', KEYS[1], ARGV[2])
redis.call('expireat', KEYS[1], ARGV[3])
return used`;
const COUNTER_MISSING = -1;

const PAT_REJECTION_REASONS: Readonly<Record<PatRejectReason, TokenRejectionReason>> = {
  rate_limit: "rate_limit",
  pat_mcp_only: "wrong_route",
  pat_dispatcher_routes_only: "wrong_route",
  pat_not_mcp: "wrong_kind",
};

// The callers (token resolver, MCP route, PAT middleware) run before dispatch, on the pool with
// row-level security enforced and no tenant set. Every statement of the audit therefore runs in the
// scope of the tenant it belongs to; the policy then lets exactly that tenant's rows through.
function inTenant<T>(tenantId: TenantId, fn: () => Promise<T>): Promise<T> {
  return runInRowLevelSecurityScope(tenantRowLevelSecurityScope(tenantId), fn);
}
export type TokenAudit = ReturnType<typeof createTokenAudit>;

type ConfigValueRow = {
  readonly key: string;
  readonly value: string | null;
  readonly tenantId: string;
};

async function readConfig(
  db: DbRunner | TenantDb,
  tenantId: TenantId,
  config: TokenAuditDeps["config"],
): Promise<{ readonly timezone: string; readonly budget: number }> {
  const resolved = new Map<string, unknown>();
  if (config) {
    for (const key of [TENANT_TIMEZONE_CONFIG_KEY, MCP_ROW_BUDGET_PER_DAY_KEY]) {
      const keyDef = config.registry.getConfigKey(key);
      if (keyDef) {
        resolved.set(key, await config.resolver.get(key, keyDef, tenantId, SYSTEM_USER_ID, db));
      }
    }
  } else {
    const rows = await selectMany<ConfigValueRow>(db, configValuesTable, {
      key: { in: [TENANT_TIMEZONE_CONFIG_KEY, MCP_ROW_BUDGET_PER_DAY_KEY] },
      tenantId: [SYSTEM_TENANT_ID, tenantId],
      userId: null,
    });
    // A tenant row wins over the system row of the same key.
    for (const key of [TENANT_TIMEZONE_CONFIG_KEY, MCP_ROW_BUDGET_PER_DAY_KEY]) {
      const own = rows.find((r) => r.key === key && r.tenantId === tenantId);
      const row = own ?? rows.find((r) => r.key === key);
      if (row?.value == null) continue;
      try {
        resolved.set(key, JSON.parse(row.value));
      } catch {
        // an unparsable stored value counts as unset
      }
    }
  }
  const tz = resolved.get(TENANT_TIMEZONE_CONFIG_KEY);
  const budget = Number(resolved.get(MCP_ROW_BUDGET_PER_DAY_KEY));
  return {
    timezone: typeof tz === "string" ? tz : DEFAULT_TIMEZONE,
    budget: Number.isFinite(budget) && budget > 0 ? budget : DEFAULT_MCP_ROW_BUDGET_PER_DAY,
  };
}

function dayBounds(now: Temporal.Instant, timezone: string) {
  const zoned = now.toZonedDateTimeISO(timezone);
  const start = zoned.startOfDay();
  return { start: start.toInstant(), resetsAt: start.add({ days: 1 }).startOfDay().toInstant() };
}

// The budget belongs to the user, not to a token: revoking a token and minting a new one must not
// hand out a fresh budget.
function budgetKey(tenantId: TenantId, userId: string, dayStartMs: number): string {
  return `mcp:rows:${tenantId}:${userId}:${dayStartMs}`;
}

// One instance per process, built at boot with the connections it works on. The daily row counter
// lives in Redis so parallel calls and several pods share it.
export function createTokenAudit({ db, redis, meter, config }: TokenAuditDeps) {
  const throttle = createTokenThrottle(redis);

  async function recordTokenAccess(args: {
    readonly tenantId: TenantId;
    readonly userId: string;
    readonly tokenId: string;
    readonly action: string;
    readonly argKeys: readonly string[];
    readonly rowCount: number;
    readonly durationMs: number;
    readonly outcome: TokenCallOutcome;
    readonly reservation?: RowReservation;
  }): Promise<void> {
    try {
      await inTenant(args.tenantId, () =>
        appendAccessLogRow(
          db,
          {
            tenantId: args.tenantId,
            actorId: clip(args.userId, SUBJECT_MAX),
            occurredAt: getTemporal().Now.instant(),
          },
          {
            subjectType: TOKEN_SUBJECT_TYPE,
            subjectId: clip(args.tokenId, SUBJECT_MAX),
            action: clip(args.action, ACTION_MAX),
            details: {
              argKeys: args.argKeys.join(",").slice(0, ARG_KEYS_MAX),
              rowCount: args.rowCount,
              durationMs: Math.round(args.durationMs),
              outcome: args.outcome,
            },
          },
        ),
      );
    } catch (err) {
      reportWriteFailure("access", args.tenantId, err);
    } finally {
      // Settles even when the log write failed: the rows were read either way.
      await args.reservation?.settle(args.rowCount).catch((err: unknown) => {
        log.error("could not settle the row reservation", {
          tenantId: args.tenantId,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
  }

  // A blind access log is an incident, not a footnote: count it and log on error level.
  function reportWriteFailure(
    kind: "access" | "rejection",
    tenantId: TenantId,
    err: unknown,
  ): void {
    emitMcpAuditWriteFailure(meter, kind);
    log.error("could not write the token access log", {
      kind,
      tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  async function queueAlert(
    tenantId: TenantId,
    tokenId: string,
    refusals: number | undefined,
  ): Promise<void> {
    await inTenant(tenantId, () =>
      appendAccessLogRow(
        db,
        { tenantId, actorId: UNKNOWN_SUBJECT, occurredAt: getTemporal().Now.instant() },
        {
          subjectType: TOKEN_ALERT_SUBJECT_TYPE,
          subjectId: tokenId,
          action: TOKEN_ALERT_ACTION,
          ...(refusals !== undefined && { details: { refusals } }),
        },
      ),
    );
  }

  // Throttled by Redis (see token-throttle.ts): one log row per token, reason and minute; the
  // hourly counter per token decides when admins are told. Never throws: a failing audit write
  // must not turn a refusal into a 500.
  async function recordTokenRejection(args: {
    readonly tenantId: TenantId;
    readonly userId?: string;
    readonly tokenId?: string;
    readonly reason: TokenRejectionReason;
    /** The tool the call asked for, when it is a real tool of the catalog (a scope refusal). */
    readonly tool?: string;
  }): Promise<void> {
    try {
      const tokenId = clip(args.tokenId ?? UNKNOWN_SUBJECT, SUBJECT_MAX);
      let perHour: number | undefined;
      let crossedThreshold = false;
      if (tokenId !== UNKNOWN_SUBJECT) {
        perHour = await throttle.bumpRejectionsPerHour(args.tenantId, tokenId);
        crossedThreshold = perHour === TOKEN_REJECTION_ALERT_THRESHOLD + 1;
        // A budget refusal repeats on every call; the minute slot below keeps its marker rows to one a minute.
        if (crossedThreshold) await queueAlert(args.tenantId, tokenId, perHour);
      }
      // The refusal that trips the alert is always logged, so the log already holds every refusal
      // the warning counts; later ones are carried by the next row (`repeats`).
      const claimed = await throttle.claimRejectionLogSlot(args.tenantId, tokenId, args.reason);
      if (!claimed && !crossedThreshold) {
        if (tokenId !== UNKNOWN_SUBJECT) await throttle.countUnlogged(args.tenantId, tokenId);
        return;
      }
      if (args.reason === "budget" && tokenId !== UNKNOWN_SUBJECT && claimed) {
        await queueAlert(args.tenantId, tokenId, perHour);
      }
      const repeats =
        1 + (tokenId === UNKNOWN_SUBJECT ? 0 : await throttle.takeUnlogged(args.tenantId, tokenId));
      await inTenant(args.tenantId, () =>
        appendAccessLogRow(
          db,
          {
            tenantId: args.tenantId,
            actorId: clip(args.userId ?? UNKNOWN_SUBJECT, SUBJECT_MAX),
            occurredAt: getTemporal().Now.instant(),
          },
          {
            subjectType: TOKEN_SUBJECT_TYPE,
            subjectId: tokenId,
            action: TOKEN_REJECTED_ACTION,
            details: {
              outcome: "rejected",
              reason: args.reason,
              repeats,
              ...(args.tool !== undefined && { tool: clip(args.tool, 64) }),
            },
          },
        ),
      );
    } catch (err) {
      reportWriteFailure("rejection", args.tenantId, err);
    }
  }

  // Value for `auth.onPatRejected` of the API server: refusals of the /api/* middleware (rate
  // limit, route guard) end up in the same log as the refusals of the MCP route.
  async function logPatRejection(info: {
    readonly user: {
      readonly id: string;
      readonly tenantId: TenantId;
      readonly pat?: { readonly tokenId: string };
    };
    readonly reason: PatRejectReason;
  }): Promise<void> {
    await recordTokenRejection({
      tenantId: info.user.tenantId,
      userId: info.user.id,
      ...(info.user.pat && { tokenId: info.user.pat.tokenId }),
      reason: PAT_REJECTION_REASONS[info.reason],
    });
  }

  // Value for `onTokenRefused` of the token verifier: calls with a revoked, expired or no longer allowed token.
  async function logTokenRefusal(info: {
    readonly tenantId: TenantId;
    readonly userId: string;
    readonly tokenId: string;
    readonly reason: "revoked" | "expired" | "kind_not_allowed";
  }): Promise<void> {
    await recordTokenRejection(info);
  }

  // Rows read today before the counter existed (first call of the day, or Redis lost its keys).
  async function usedFromAccessLog(
    tenantId: TenantId,
    userId: string,
    start: Temporal.Instant,
  ): Promise<number> {
    const rows = await inTenant(tenantId, () =>
      executeRawQuery<{ used: string }>(
        db,
        `SELECT COALESCE(SUM(CASE WHEN jsonb_typeof(details->'rowCount') = 'number'
                                  THEN (details->>'rowCount')::numeric ELSE 0 END), 0)::text AS used
           FROM "${accessLogTableMeta.tableName}"
          WHERE tenant_id = $1 AND subject_type = $2 AND actor_id = $3 AND occurred_at >= $4::timestamptz`,
        [tenantId, TOKEN_SUBJECT_TYPE, clip(userId, SUBJECT_MAX), start.toString()],
      ),
    );
    return Number(rows[0]?.used ?? 0);
  }

  // Budget semantics: before the call, `reserveRows` (the most one call can return) is added to the
  // user's daily counter (all tokens of the user together) in one atomic step. If that pushes the counter past the budget the
  // reservation is taken back and the call is refused until the tenant-timezone day rolls over.
  // The budget is therefore never exceeded, not even by parallel calls or several pods; the price is
  // that a call close to the budget can be refused although it would have returned few rows.
  // `recordTokenAccess` settles the reservation against the rows actually returned. `now` is for tests.
  async function checkTokenRowBudget(args: {
    readonly tenantId: TenantId;
    readonly userId: string;
    readonly reserveRows: number;
    readonly now?: Temporal.Instant;
  }): Promise<
    | { readonly ok: true; readonly reservation: RowReservation }
    | { readonly ok: false; readonly resetsAt: Temporal.Instant }
  > {
    const now = args.now ?? getTemporal().Now.instant();
    const { timezone, budget } = await inTenant(args.tenantId, () =>
      readConfig(db, args.tenantId, config),
    );
    const { start, resetsAt } = dayBounds(now, timezone);
    const key = budgetKey(args.tenantId, args.userId, start.epochMilliseconds);
    const expiresAtSeconds =
      Math.ceil(resetsAt.epochMilliseconds / 1000) + BUDGET_KEY_GRACE_SECONDS;

    // The access log is only read when the counter is missing; the script still decides atomically.
    const reserve = async (seed: number | undefined): Promise<number> =>
      Number(
        await redis.eval(RESERVE_ROWS, 1, key, seed ?? "", args.reserveRows, expiresAtSeconds),
      );
    let used = await reserve(undefined);
    if (used === COUNTER_MISSING) {
      used = await reserve(await usedFromAccessLog(args.tenantId, args.userId, start));
    }
    if (used > budget) {
      await redis.decrby(key, args.reserveRows);
      return { ok: false, resetsAt };
    }

    let settled = false;
    let held = args.reserveRows;
    const reservation: RowReservation = {
      settle: async (actualRows) => {
        if (settled) return;
        settled = true;
        const unused = held - actualRows;
        if (unused !== 0) await redis.decrby(key, unused);
      },
      fits: async (totalRows) => {
        const extra = totalRows - held;
        if (extra <= 0) return true;
        if ((await redis.incrby(key, extra)) > budget) {
          await redis.decrby(key, extra);
          return false;
        }
        held = totalRows;
        return true;
      },
    };
    return { ok: true, reservation };
  }

  return {
    recordTokenAccess,
    recordTokenRejection,
    logPatRejection,
    logTokenRefusal,
    checkTokenRowBudget,
  };
}
