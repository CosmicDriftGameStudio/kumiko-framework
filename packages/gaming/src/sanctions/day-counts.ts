import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import * as z from "zod";
import { clampCount } from "../clamp-count.ts";
import {
  decodeCursor,
  encodeCursor,
  MAX_PAGE_SIZE,
  type PageRequest,
  pageSizeOf,
} from "../paging.ts";
import { streakDayOf } from "../streaks/streaks.ts";
import { gameSanctionDayTable } from "./table.ts";

const DAY_LOCK_NAMESPACE = 0x67_73_61_6e; // 'gsan'
const DAY_MS = 86_400_000;
const DEFAULT_LIST_DAYS = 7;
const DEFAULT_KEEP_DAYS = 90;
const DEFAULT_MAX_HOLDERS = 20;
const MAX_APP_VERSION_LENGTH = 64;
const VERSION_SCAN_BATCH = 1000;

/** A handler's or a job's context. */
export type DayCountContext = Pick<HandlerContext, "tz"> & { readonly db: TenantDb };
export type DayReportContext = DayCountContext & Pick<HandlerContext, "user">;

export type DayReport<Counter extends string> = {
  /** Added to today's counters; whole numbers, not negative. */
  readonly counts?: Readonly<Partial<Record<Counter, number>>>;
  readonly appVersion?: string;
};

export type PlayerDay = {
  readonly userId: string;
  /** UTC day, "YYYY-MM-DD". */
  readonly day: string;
  readonly counters: Readonly<Record<string, number>>;
  /** Counters that went over their limit; the day is marked if there is one. */
  readonly exceeded: readonly string[];
  readonly appVersion: string | null;
};

export type MarkedDaysPage = {
  readonly days: readonly PlayerDay[];
  readonly nextCursor: string | null;
};

export type RareAppVersion = {
  readonly userId: string;
  readonly appVersion: string;
  /** The player's last day with this version. */
  readonly day: string;
};

const playerDaySchema = z.object({
  userId: z.string(),
  day: z.string(),
  counters: z.record(z.string(), z.number()),
  exceeded: z.array(z.string()),
  appVersion: z.string().nullable(),
});

export const toPlayerDay = (row: unknown): PlayerDay => playerDaySchema.parse(row);

const cursorSchema = z.object({ day: z.iso.date(), userId: z.string() });

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

const nextDay = (day: string) => getTemporal().PlainDate.from(day).add({ days: 1 }).toString();

export function createDayCounts<Counter extends string>(options: {
  readonly dailyLimits: Readonly<Record<Counter, number>>;
  readonly keepDays?: number;
}) {
  const limits = new Map<string, number>(Object.entries(options.dailyLimits));
  const { keepDays = DEFAULT_KEEP_DAYS } = options;
  for (const [name, limit] of limits) {
    if (!isCount(limit)) {
      throw new InternalError({
        message: `game sanctions: the daily limit of "${name}" must be a whole number, not negative`,
      });
    }
  }
  if (!(Number.isInteger(keepDays) && keepDays >= 1)) {
    throw new InternalError({ message: "game sanctions: keepDays must be at least 1" });
  }

  const dayBack = (ctx: DayCountContext, days: number) =>
    streakDayOf(ctx.tz.now().epochMilliseconds - days * DAY_MS);

  // Today counts as one of the `days`.
  const firstDayOf = (ctx: DayCountContext, days: number | undefined) =>
    dayBack(ctx, clampCount(days, DEFAULT_LIST_DAYS, 1, keepDays + 1) - 1);

  async function report(ctx: DayReportContext, { counts, appVersion }: DayReport<Counter>) {
    const added = Object.entries<number | undefined>(counts ?? {}).flatMap(([name, value]) => {
      if (value === undefined) return [];
      if (!limits.has(name) || !isCount(value)) {
        throw new InternalError({
          message: `game sanctions: "${name}" needs a daily limit and a whole, not negative count`,
        });
      }
      return value > 0 ? [{ name, value }] : [];
    });
    const version = appVersion?.slice(0, MAX_APP_VERSION_LENGTH) || undefined;
    if (added.length === 0 && version === undefined) return;

    const userId = String(ctx.user.id);
    const day = dayBack(ctx, 0);
    const key = { tenantId: ctx.db.tenantId, userId, day };
    await ctx.db.advisoryXactLock(DAY_LOCK_NAMESPACE, userId);
    const row = await ctx.db.fetchOne(gameSanctionDayTable, key);
    const held = row ? toPlayerDay(row) : undefined;
    const counters: Record<string, number> = { ...held?.counters };
    const exceeded = new Set(held?.exceeded);
    for (const { name, value } of added) {
      const total = (counters[name] ?? 0) + value;
      counters[name] = total;
      if (total > (limits.get(name) ?? total)) exceeded.add(name);
    }
    const values = {
      counters,
      exceeded: [...exceeded],
      marked: exceeded.size > 0,
      appVersion: version ?? held?.appVersion ?? null,
    };
    if (held) await ctx.db.updateMany(gameSanctionDayTable, values, key);
    else await ctx.db.insertOne(gameSanctionDayTable, { ...key, ...values });
  }

  /** Newest day first, for the staff to look at. */
  async function markedDays(
    ctx: DayCountContext,
    request: PageRequest & { readonly days?: number } = {},
  ): Promise<MarkedDaysPage> {
    const size = pageSizeOf(request.limit);
    const from = firstDayOf(ctx, request.days);
    const after =
      request.cursor === undefined ? undefined : decodeCursor(cursorSchema, request.cursor);
    const marked = { tenantId: ctx.db.tenantId, marked: true };
    // Where clauses have no OR: the rest of the cursor's day, then the earlier days.
    const ranges = after
      ? [
          { ...marked, day: after.day, userId: { gt: after.userId } },
          { ...marked, day: { lt: after.day, gte: from } },
        ]
      : [{ ...marked, day: { gte: from } }];
    const found: PlayerDay[] = [];
    for (const where of ranges) {
      // One more than asked for tells whether another page follows.
      if (found.length > size) break;
      const rows = await ctx.db.selectMany(gameSanctionDayTable, where, {
        orderBy: [
          { col: "day", direction: "desc" },
          { col: "userId", direction: "asc" },
        ],
        limit: size + 1 - found.length,
      });
      found.push(...rows.map(toPlayerDay));
    }
    const days = found.slice(0, size);
    const last = days.at(-1);
    return {
      days,
      nextCursor:
        found.length > size && last ? encodeCursor({ day: last.day, userId: last.userId }) : null,
    };
  }

  /** A player's counters, newest day first. */
  async function daysOf(
    ctx: DayCountContext,
    userId: string,
    request: { readonly limit?: number } = {},
  ): Promise<readonly PlayerDay[]> {
    const rows = await ctx.db.selectMany(
      gameSanctionDayTable,
      { tenantId: ctx.db.tenantId, userId },
      { orderBy: [{ col: "day", direction: "desc" }], limit: pageSizeOf(request.limit) },
    );
    return rows.map(toPlayerDay);
  }

  /**
   * Players whose app calls itself something hardly anybody else does, newest first, at most 200.
   * Empty as long as no version is common: before that, every one would be rare.
   */
  async function rareAppVersions(
    ctx: DayCountContext,
    request: { readonly days?: number; readonly maxHolders?: number } = {},
  ): Promise<readonly RareAppVersion[]> {
    const { maxHolders = DEFAULT_MAX_HOLDERS } = request;
    // null: common; its holders are not worth remembering
    const holders = new Map<string, Map<string, string> | null>();
    const today = dayBack(ctx, 0);
    for (let day = firstDayOf(ctx, request.days); day <= today; day = nextDay(day)) {
      let after = "";
      let batch: number;
      do {
        const rows = await ctx.db.selectMany(
          gameSanctionDayTable,
          { tenantId: ctx.db.tenantId, day, userId: { gt: after } },
          { orderBy: [{ col: "userId", direction: "asc" }], limit: VERSION_SCAN_BATCH },
        );
        batch = rows.length;
        for (const { userId, appVersion } of rows.map(toPlayerDay)) {
          after = userId;
          if (appVersion === null) continue;
          const users = holders.get(appVersion);
          if (users === null) continue;
          const next = (users ?? new Map<string, string>()).set(userId, day);
          holders.set(appVersion, next.size > maxHolders ? null : next);
        }
      } while (batch === VERSION_SCAN_BATCH);
    }
    if (![...holders.values()].includes(null)) return [];
    return [...holders]
      .flatMap(([appVersion, users]) =>
        [...(users ?? [])].map(([userId, day]) => ({ userId, appVersion, day })),
      )
      .sort((a, b) => b.day.localeCompare(a.day) || a.userId.localeCompare(b.userId))
      .slice(0, MAX_PAGE_SIZE);
  }

  async function prune(ctx: DayCountContext): Promise<void> {
    await ctx.db.deleteMany(gameSanctionDayTable, { day: { lt: dayBack(ctx, keepDays) } });
  }

  return { report, markedDays, daysOf, rareAppVersions, prune };
}
