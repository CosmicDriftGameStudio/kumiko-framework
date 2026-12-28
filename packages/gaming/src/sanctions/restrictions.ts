import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import {
  InternalError,
  reraiseAsKumikoError,
  UnprocessableError,
} from "@cosmicdrift/kumiko-framework/errors";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import * as z from "zod";
import { allPages, ownTenant, type PageRequest, pageSizeOf } from "../paging.ts";
import {
  type GameSanctionLevel,
  GameSanctionLevels,
  gameSanctionExecutor,
  MAX_SANCTION_LEVEL_LENGTH,
  MAX_SANCTION_REASON_LENGTH,
  NO_END_MS,
} from "./entity.ts";

/** For reading: a query handler's context or a job's. */
export type SanctionReadContext = Pick<HandlerContext, "tz"> & { readonly db: TenantDb };
/** A write handler's context; `impose` and `lift` record the signed-in user. */
export type SanctionContext = SanctionReadContext & Pick<HandlerContext, "user">;

const timeSchema = z
  .unknown()
  .transform((value) =>
    value === null || value === undefined
      ? null
      : getTemporal().Instant.from(String(value)).epochMilliseconds,
  );

const sanctionSchema = z.object({
  id: z.string(),
  userId: z.string(),
  level: z.string(),
  /** Null if none was given, or once the player's encryption key is erased. */
  reason: z.string().nullable(),
  imposedBy: z.string(),
  imposedAt: timeSchema.pipe(z.number()),
  /** Null: in force until lifted. */
  until: timeSchema.pipe(z.number()).transform((end) => (end < NO_END_MS ? end : null)),
  liftedAt: timeSchema,
  liftedBy: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
});

type StoredSanction = Readonly<z.infer<typeof sanctionSchema>>;

/** All times are epoch milliseconds. */
export type Sanction<Level extends string = GameSanctionLevel> = Omit<StoredSanction, "level"> & {
  readonly level: Level;
};

const toSanction = (row: unknown): StoredSanction => sanctionSchema.parse(row);

export type ImposeRequest<Level extends string = GameSanctionLevel> = {
  readonly userId: string;
  readonly level: Level;
  /**
   * Written by the staff; treated as personal data of the player. Required unless the sanctions
   * were created with `isReasonOptional`.
   */
  readonly reason?: string;
  /** Without it the sanction holds until it is lifted. */
  readonly until?: number;
};

export type LiftOutcome =
  | { readonly kind: "lifted"; readonly userId: string }
  | { readonly kind: "not-found" }
  | { readonly kind: "already-ended" };

export type Restriction = {
  /** Also true for a banned player. */
  readonly isMuted: boolean;
  readonly isBanned: boolean;
  /** When the player may write again, bans included; null if not muted or muted without an end. */
  readonly mutedUntil: number | null;
  /** When the player may play again; null if not banned or banned without an end. */
  readonly bannedUntil: number | null;
  /** Warnings in force; they restrict nothing. */
  readonly warnings: number;
};

export type SanctionPage<Level extends string = GameSanctionLevel> = {
  readonly sanctions: readonly Sanction<Level>[];
  /** Pass it back to get the next page; null after the last one. */
  readonly nextCursor: string | null;
};

export type ImportSanctionRequest<Level extends string = GameSanctionLevel> = {
  readonly userId: string;
  readonly level: Level;
  readonly reason?: string | null;
  readonly imposedBy: string;
  /** All times epoch ms. Together with player and level it identifies the sanction. */
  readonly imposedAt: number;
  /** Null or left out: in force until lifted. */
  readonly until?: number | null;
  readonly liftedAt?: number;
  readonly liftedBy?: string;
};

export type ImportSanctionOutcome = "imported" | "already-there" | "forgotten";

const SANCTION_IMPORT_LOCK_NAMESPACE = 0x67_73_61_6e; // 'gsan'
const IMPORTED_SANCTION_ID_NAMESPACE = "6f1d9c2e-4b7a-4e53-9a58-3c0d2b8e7f14";

const systemOf = (ctx: SanctionReadContext) => createSystemUser(ctx.db.tenantId);
const nowOf = (ctx: SanctionReadContext) => ctx.tz.now().epochMilliseconds;
const instantOf = (epochMs: number) => getTemporal().Instant.fromEpochMilliseconds(epochMs);

const isInForce = ({ liftedAt, until }: StoredSanction, now: number) =>
  liftedAt === null && (until === null || until > now);

type ListArguments = Parameters<typeof gameSanctionExecutor.list>;
type Filters = NonNullable<ListArguments[0]["filters"]>;

const inForceFilters = (ctx: SanctionReadContext): Filters => [
  { field: "liftedAt", op: "eq", value: null },
  { field: "until", op: "gt", value: ctx.tz.now().toString() },
];

async function listSanctions(
  user: ListArguments[1],
  db: ListArguments[2],
  { cursor, ...query }: Omit<ListArguments[0], "cursor"> & { cursor?: string | undefined },
): Promise<SanctionPage<string>> {
  const filters: Filters = [ownTenant(db.tenantId), ...(query.filters ?? [])];
  const page = await gameSanctionExecutor.list(
    { ...query, filters, ...(cursor !== undefined && { cursor }) },
    user,
    db,
  );
  return { sanctions: page.rows.map(toSanction), nextCursor: page.nextCursor };
}

export async function sanctionsOfPlayer(
  user: ListArguments[1],
  db: ListArguments[2],
  userId: string,
  filters: Filters = [],
): Promise<readonly StoredSanction[]> {
  return allPages(
    (page) =>
      listSanctions(user, db, {
        filters: [{ field: "userId", op: "eq", value: userId }, ...filters],
        ...page,
      }),
    (page) => page.sanctions,
  );
}

const latestEnd = (restricting: readonly StoredSanction[]) => {
  const end = Math.max(...restricting.map(({ until }) => until ?? NO_END_MS));
  return restricting.length > 0 && end < NO_END_MS ? end : null;
};

const inForceRows = (ctx: SanctionReadContext, userId: string) =>
  sanctionsOfPlayer(systemOf(ctx), ctx.db, userId, inForceFilters(ctx));

export function createRestrictions<Extra extends string>(options: {
  readonly extraLevels?: readonly Extra[];
  readonly isReasonOptional?: boolean;
}) {
  type Level = GameSanctionLevel | Extra;
  const { extraLevels = [], isReasonOptional = false } = options;
  const levels = new Set<string>(Object.values(GameSanctionLevels));
  for (const level of extraLevels) {
    if (level === "" || level.length > MAX_SANCTION_LEVEL_LENGTH || levels.has(level)) {
      throw new InternalError({
        message: `game sanctions: the extra level "${level}" must be new and 1 to ${MAX_SANCTION_LEVEL_LENGTH} characters long`,
      });
    }
    levels.add(level);
  }

  const isConfigured = (sanction: StoredSanction): sanction is Sanction<Level> =>
    levels.has(sanction.level);

  function configured(sanction: StoredSanction): Sanction<Level> {
    if (isConfigured(sanction)) return sanction;
    throw new InternalError({
      message: `game sanctions: "${sanction.level}" is stored but no longer in extraLevels`,
    });
  }

  const configuredPage = ({ sanctions, nextCursor }: SanctionPage<string>) => ({
    sanctions: sanctions.map(configured),
    nextCursor,
  });

  async function impose(
    ctx: SanctionContext,
    request: ImposeRequest<Level>,
  ): Promise<Sanction<Level>> {
    const { userId, level, until } = request;
    if (!levels.has(level)) throw new UnprocessableError("invalid_level");
    const reason = request.reason?.trim() || null;
    const isMissing = reason === null && !isReasonOptional;
    if (isMissing || (reason?.length ?? 0) > MAX_SANCTION_REASON_LENGTH) {
      throw new UnprocessableError("invalid_reason");
    }
    const now = nowOf(ctx);
    if (until !== undefined && !(Number.isSafeInteger(until) && until > now && until < NO_END_MS)) {
      throw new UnprocessableError("invalid_until");
    }
    const imposedBy = String(ctx.user.id);
    const created = await gameSanctionExecutor.create(
      {
        userId,
        level,
        ...(reason !== null && { reason }),
        imposedBy,
        imposedAt: instantOf(now),
        until: instantOf(until ?? NO_END_MS),
      },
      systemOf(ctx),
      ctx.db,
    );
    if (!created.isSuccess) throw reraiseAsKumikoError(created.error);
    return {
      id: String(created.data.id),
      userId,
      level,
      reason,
      imposedBy,
      imposedAt: now,
      until: until ?? null,
      liftedAt: null,
      liftedBy: null,
    };
  }

  async function lift(ctx: SanctionContext, sanctionId: string): Promise<LiftOutcome> {
    if (!z.uuid().safeParse(sanctionId).success) return { kind: "not-found" };
    const row = await gameSanctionExecutor.detail({ id: sanctionId }, systemOf(ctx), ctx.db);
    // detail has the same scope as list: a system tenant's row is visible but not this tenant's.
    if (!row || row["tenantId"] !== ctx.db.tenantId) return { kind: "not-found" };
    const now = nowOf(ctx);
    const sanction = toSanction(row);
    if (!isInForce(sanction, now)) return { kind: "already-ended" };
    const updated = await gameSanctionExecutor.update(
      {
        id: sanctionId,
        version: z.number().parse(row["version"]),
        changes: { liftedAt: instantOf(now), liftedBy: String(ctx.user.id) },
      },
      systemOf(ctx),
      ctx.db,
    );
    if (!updated.isSuccess) throw reraiseAsKumikoError(updated.error);
    return { kind: "lifted", userId: sanction.userId };
  }

  /**
   * For server-side migration only: takes over a sanction as it was, ended and lifted ones
   * included. Repeating it changes nothing, and a forgotten one stays forgotten.
   */
  async function importSanction(
    ctx: SanctionReadContext,
    request: ImportSanctionRequest<Level>,
  ): Promise<ImportSanctionOutcome> {
    const { userId, level, imposedBy, imposedAt, until, liftedAt, liftedBy } = request;
    if (!levels.has(level)) throw new UnprocessableError("invalid_level");
    const reason = request.reason?.trim() || null;
    if ((reason?.length ?? 0) > MAX_SANCTION_REASON_LENGTH) {
      throw new UnprocessableError("invalid_reason");
    }
    if ((until ?? 0) >= NO_END_MS) throw new UnprocessableError("invalid_until");
    await ctx.db.advisoryXactLock(SANCTION_IMPORT_LOCK_NAMESPACE, userId);
    const known = await sanctionsOfPlayer(systemOf(ctx), ctx.db, userId);
    if (known.some((one) => one.level === level && one.imposedAt === imposedAt)) {
      return "already-there";
    }
    const id = Bun.randomUUIDv5(
      JSON.stringify([ctx.db.tenantId, userId, level, imposedAt]),
      IMPORTED_SANCTION_ID_NAMESPACE,
    );
    const created = await gameSanctionExecutor.create(
      {
        id,
        userId,
        level,
        ...(reason !== null && { reason }),
        imposedBy,
        imposedAt: instantOf(imposedAt),
        until: instantOf(until ?? NO_END_MS),
        ...(liftedAt !== undefined && { liftedAt: instantOf(liftedAt) }),
        ...(liftedBy !== undefined && { liftedBy }),
      },
      systemOf(ctx),
      ctx.db,
    );
    if (!created.isSuccess) {
      // Only this function writes under the derived id, so a stream without a row was forgotten.
      if (created.error.code === "version_conflict") return "forgotten";
      throw reraiseAsKumikoError(created.error);
    }
    return "imported";
  }

  async function restrictionOf(ctx: SanctionReadContext, userId: string): Promise<Restriction> {
    const inForce = await inForceRows(ctx, userId);
    const bans = inForce.filter(({ level }) => level === GameSanctionLevels.ban);
    const mutes = inForce.filter(({ level }) => level === GameSanctionLevels.mute);
    return {
      isMuted: mutes.length + bans.length > 0,
      isBanned: bans.length > 0,
      mutedUntil: latestEnd([...mutes, ...bans]),
      bannedUntil: latestEnd(bans),
      warnings: inForce.filter(({ level }) => level === GameSanctionLevels.warning).length,
    };
  }

  /** Every sanction in force for one player, the game's own levels included. */
  async function inForceOf(
    ctx: SanctionReadContext,
    userId: string,
  ): Promise<readonly Sanction<Level>[]> {
    return (await inForceRows(ctx, userId)).map(configured);
  }

  /** The sanctions of one level in force; a player with two of them appears once per sanction. */
  async function inForceByLevel(
    ctx: SanctionReadContext,
    level: Level,
    request: PageRequest = {},
  ): Promise<SanctionPage<Level>> {
    return configuredPage(
      await listSanctions(systemOf(ctx), ctx.db, {
        filters: [{ field: "level", op: "eq", value: level }, ...inForceFilters(ctx)],
        limit: pageSizeOf(request.limit),
        cursor: request.cursor,
      }),
    );
  }

  /** The bans in force; a player with two of them appears once per ban. */
  const banned = (ctx: SanctionReadContext, request?: PageRequest) =>
    inForceByLevel(ctx, GameSanctionLevels.ban, request);

  /** Every sanction a player ever had, newest first. */
  async function historyOf(
    ctx: SanctionReadContext,
    userId: string,
    request: PageRequest = {},
  ): Promise<SanctionPage<Level>> {
    return configuredPage(
      await listSanctions(systemOf(ctx), ctx.db, {
        filters: [{ field: "userId", op: "eq", value: userId }],
        sort: "imposedAt",
        sortDirection: "desc",
        limit: pageSizeOf(request.limit),
        cursor: request.cursor,
      }),
    );
  }

  return {
    impose,
    lift,
    importSanction,
    restrictionOf,
    inForceOf,
    inForceByLevel,
    banned,
    historyOf,
  };
}
