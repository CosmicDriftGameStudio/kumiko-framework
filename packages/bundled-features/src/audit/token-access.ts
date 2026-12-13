import { type DbRunner, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  emitMcpAuditWriteFailure,
  type ObservabilityProvider,
} from "@cosmicdrift/kumiko-framework/observability";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import type { Redis } from "ioredis";
import { configValuesTable } from "../config/index.ts";
import { type AccessLogDetails, accessLogTable, appendAccessLogRow } from "./access-log.ts";
import { createTokenThrottle } from "./token-throttle.ts";
import {
  DEFAULT_MCP_ROW_BUDGET_PER_DAY,
  MCP_ROW_BUDGET_PER_DAY_KEY,
  TOKEN_ALERT_ACTION,
  TOKEN_ALERT_SUBJECT_TYPE,
  TOKEN_REJECTED_ACTION,
  TOKEN_REJECTION_ALERT_THRESHOLD,
  TOKEN_SUBJECT_TYPE,
} from "./web/constants.ts";

export const TOKEN_REJECTION_REASONS = [
  "scope",
  "rate_limit",
  "feature_disabled",
  "budget",
  "origin",
] as const;
export type TokenRejectionReason = (typeof TOKEN_REJECTION_REASONS)[number];

export type TokenCallOutcome = "ok" | "error";

// Rows held back for one call before it runs. `settle` hands back what the call did not use and is
// idempotent, so the caller can put it in a `finally` and settle again on the normal path.
export type RowReservation = {
  readonly settle: (actualRows: number) => Promise<void>;
  /** Grows the hold to `totalRows` if the daily budget still has room; false leaves it unchanged. */
  readonly fits: (totalRows: number) => Promise<boolean>;
};

const TENANT_TIMEZONE_KEY = "tenant:config:timezone";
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
};

const log = createFallbackLogger("token-audit");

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
): Promise<{ readonly timezone: string; readonly budget: number }> {
  const rows = await selectMany<ConfigValueRow>(db, configValuesTable, {
    key: { in: [TENANT_TIMEZONE_KEY, MCP_ROW_BUDGET_PER_DAY_KEY] },
    tenantId: [SYSTEM_TENANT_ID, tenantId],
    userId: null,
  });
  // A tenant row wins over the system row of the same key.
  const pick = (key: string): unknown => {
    const own = rows.find((r) => r.key === key && r.tenantId === tenantId);
    const row = own ?? rows.find((r) => r.key === key);
    if (row?.value == null) return undefined;
    try {
      return JSON.parse(row.value);
    } catch {
      return undefined;
    }
  };
  const tz = pick(TENANT_TIMEZONE_KEY);
  const budget = Number(pick(MCP_ROW_BUDGET_PER_DAY_KEY));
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

function budgetKey(tenantId: TenantId, tokenId: string, dayStartMs: number): string {
  return `mcp:rows:${tenantId}:${tokenId}:${dayStartMs}`;
}

// One instance per process, built at boot with the connections it works on. The daily row counter
// lives in Redis so parallel calls and several pods share it.
export function createTokenAudit({ db, redis, meter }: TokenAuditDeps) {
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

  async function queueAlert(tenantId: TenantId, tokenId: string): Promise<void> {
    await inTenant(tenantId, () =>
      appendAccessLogRow(
        db,
        { tenantId, actorId: UNKNOWN_SUBJECT, occurredAt: getTemporal().Now.instant() },
        { subjectType: TOKEN_ALERT_SUBJECT_TYPE, subjectId: tokenId, action: TOKEN_ALERT_ACTION },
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
  }): Promise<void> {
    try {
      const tokenId = clip(args.tokenId ?? UNKNOWN_SUBJECT, SUBJECT_MAX);
      if (tokenId !== UNKNOWN_SUBJECT) {
        const perHour = await throttle.bumpRejectionsPerHour(args.tenantId, tokenId);
        // A budget refusal repeats on every call; the minute slot below keeps its marker rows to one a minute.
        if (perHour === TOKEN_REJECTION_ALERT_THRESHOLD + 1)
          await queueAlert(args.tenantId, tokenId);
      }
      if (!(await throttle.claimRejectionLogSlot(args.tenantId, tokenId, args.reason))) return;
      if (args.reason === "budget" && tokenId !== UNKNOWN_SUBJECT) {
        await queueAlert(args.tenantId, tokenId);
      }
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
            details: { outcome: "rejected", reason: args.reason },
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
    readonly reason: string;
  }): Promise<void> {
    await recordTokenRejection({
      tenantId: info.user.tenantId,
      userId: info.user.id,
      ...(info.user.pat && { tokenId: info.user.pat.tokenId }),
      reason: info.reason === "rate_limit" ? "rate_limit" : "scope",
    });
  }

  // Rows read today before the counter existed (first call of the day, or Redis lost its keys).
  async function usedFromAccessLog(
    tenantId: TenantId,
    tokenId: string,
    start: Temporal.Instant,
  ): Promise<number> {
    const rows = await inTenant(tenantId, () =>
      selectMany<{ details: AccessLogDetails }>(db, accessLogTable, {
        tenantId,
        subjectType: TOKEN_SUBJECT_TYPE,
        subjectId: tokenId,
        occurredAt: { gte: start },
      }),
    );
    let used = 0;
    for (const row of rows) {
      const count = row.details["rowCount"];
      if (typeof count === "number") used += count;
    }
    return used;
  }

  // Budget semantics: before the call, `reserveRows` (the most one call can return) is added to the
  // token's daily counter in one atomic step. If that pushes the counter past the budget the
  // reservation is taken back and the call is refused until the tenant-timezone day rolls over.
  // The budget is therefore never exceeded, not even by parallel calls or several pods; the price is
  // that a call close to the budget can be refused although it would have returned few rows.
  // `recordTokenAccess` settles the reservation against the rows actually returned. `now` is for tests.
  async function checkTokenRowBudget(args: {
    readonly tenantId: TenantId;
    readonly tokenId: string;
    readonly reserveRows: number;
    readonly now?: Temporal.Instant;
  }): Promise<
    | { readonly ok: true; readonly reservation: RowReservation }
    | { readonly ok: false; readonly resetsAt: Temporal.Instant }
  > {
    const now = args.now ?? getTemporal().Now.instant();
    const { timezone, budget } = await inTenant(args.tenantId, () => readConfig(db, args.tenantId));
    const { start, resetsAt } = dayBounds(now, timezone);
    const key = budgetKey(args.tenantId, args.tokenId, start.epochMilliseconds);
    const expiresAtSeconds =
      Math.ceil(resetsAt.epochMilliseconds / 1000) + BUDGET_KEY_GRACE_SECONDS;

    if ((await redis.exists(key)) === 0) {
      const seeded = await usedFromAccessLog(args.tenantId, args.tokenId, start);
      await redis.set(key, String(seeded), "NX");
    }
    const used = await redis.incrby(key, args.reserveRows);
    await redis.expireat(key, expiresAtSeconds);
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

  return { recordTokenAccess, recordTokenRejection, logPatRejection, checkTokenRowBudget };
}
