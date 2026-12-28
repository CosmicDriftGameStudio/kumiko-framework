// Separate feature so that games without the user-data-rights pipeline don't pull it in.

import {
  createEventStoreExecutor,
  entityTableFromRegistry,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  EXT_USER_DATA,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { allPages, ownTenant } from "../paging.ts";
import { blockersOf } from "./blocks.ts";
import {
  GAME_REPORT_ENTITY_NAME,
  GAME_SOCIAL_FEATURE,
  gameReportEntity,
  OPEN_REPORT,
} from "./entity.ts";
import { otherOf, toFriendship } from "./friends.ts";
import { toOwnReport, toReport } from "./reports.ts";
import {
  GAME_BLOCK_ENTITY_NAME,
  GAME_FRIENDSHIP_ENTITY_NAME,
  gameBlockTable,
  gameFriendshipTable,
} from "./table.ts";

type HookContext = Parameters<UserDataExportHook>[0];

// A game without reports mounts the same feature and has no report entity.
const hasReports = (ctx: HookContext) =>
  ctx.registry.getEntity(GAME_REPORT_ENTITY_NAME) !== undefined;

function reportExecutorOf(ctx: HookContext) {
  const table = entityTableFromRegistry(ctx.registry, GAME_REPORT_ENTITY_NAME, gameReportEntity);
  return createEventStoreExecutor(table, gameReportEntity, { entityName: GAME_REPORT_ENTITY_NAME });
}

// Through the executor, which decrypts evidence and note.
async function reportsWhere(ctx: HookContext, field: "reporterId" | "reportedId") {
  const executor = reportExecutorOf(ctx);
  return allPages(
    (page) =>
      executor.list(
        { filters: [ownTenant(ctx.tenantId), { field, op: "eq", value: ctx.userId }], ...page },
        createSystemUser(ctx.tenantId),
        ctx.db,
      ),
    (page) => page.rows.map(toReport),
  );
}

const DAY_MS = 86_400_000;

// The exact time of a decision could be matched against what a reporter was told.
const dayOf = (epochMs: number | null) => (epochMs === null ? null : epochMs - (epochMs % DAY_MS));

export type GameSocialUserDataOptions = {
  /** Default true. False if the game's `reportExtra` holds only internal notes. */
  readonly exportReportExtra?: boolean;
};

export function reportExportHook({
  exportReportExtra = true,
}: GameSocialUserDataOptions): UserDataExportHook {
  return async (ctx) => {
    if (!hasReports(ctx)) return null;
    const filed = await reportsWhere(ctx, "reporterId");
    const about = await reportsWhere(ctx, "reportedId");
    const rows = [
      ...filed.map(toOwnReport),
      // Open ones would give away a running review; id, reporter, staff and staff note stay out.
      ...about
        .filter(({ outcome }) => outcome !== OPEN_REPORT)
        .map((report) => ({
          reason: report.reason,
          subjectKind: report.subjectKind,
          subjectId: report.subjectId,
          evidence: report.evidence,
          verdict: report.outcome,
          ...(report.decisionReason !== null && { decisionReason: report.decisionReason }),
          ...(exportReportExtra && report.extra !== null && { extra: report.extra }),
          ...(exportReportExtra && report.mark !== null && { mark: report.mark }),
          decidedAt: dayOf(report.decidedAt),
        })),
    ];
    return rows.length === 0 ? null : { entity: GAME_REPORT_ENTITY_NAME, rows };
  };
}

export const gameReportExportHook = reportExportHook({});

// Both strategies forget, filed by the player or about him.
export const gameReportDeleteHook: UserDataDeleteHook = async (ctx) => {
  if (!hasReports(ctx)) return;
  const executor = reportExecutorOf(ctx);
  const systemUser = createSystemUser(ctx.tenantId);
  for (const field of ["reporterId", "reportedId"] as const) {
    for (const { id } of await reportsWhere(ctx, field)) {
      const result = await executor.forget({ id }, systemUser, ctx.db);
      if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
    }
  }
};

export const gameFriendshipExportHook: UserDataExportHook = async (ctx) => {
  const found = [
    ...(await ctx.db.selectMany(gameFriendshipTable, {
      tenantId: ctx.tenantId,
      userA: ctx.userId,
    })),
    ...(await ctx.db.selectMany(gameFriendshipTable, {
      tenantId: ctx.tenantId,
      userB: ctx.userId,
    })),
  ].map(toFriendship);
  // A friendship kept through a block is hidden from the blocked player here too.
  const blockers = await blockersOf(ctx, ctx.userId);
  const visible = found.filter((one) => !blockers.has(otherOf(one, ctx.userId)));
  if (visible.length === 0) return null;
  return {
    entity: GAME_FRIENDSHIP_ENTITY_NAME,
    rows: visible.map((one) => ({
      userId: otherOf(one, ctx.userId),
      accepted: one.accepted,
      requestedByYou: one.requestedBy === ctx.userId,
      since: one.since,
    })),
  };
};

export const gameFriendshipDeleteHook: UserDataDeleteHook = async (ctx) => {
  await ctx.db.deleteMany(gameFriendshipTable, { tenantId: ctx.tenantId, userA: ctx.userId });
  await ctx.db.deleteMany(gameFriendshipTable, { tenantId: ctx.tenantId, userB: ctx.userId });
};

// Only the blocks the player set: an export must not tell him who blocked him.
export const gameBlockExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db.selectMany(gameBlockTable, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return {
    entity: GAME_BLOCK_ENTITY_NAME,
    rows: rows.map((row) => ({ ...row, since: String(row["since"]) })),
  };
};

export const gameBlockDeleteHook: UserDataDeleteHook = async (ctx) => {
  await ctx.db.deleteMany(gameBlockTable, { tenantId: ctx.tenantId, userId: ctx.userId });
  await ctx.db.deleteMany(gameBlockTable, { tenantId: ctx.tenantId, blockedUserId: ctx.userId });
};

export const createGameSocialUserDataFeature = (options: GameSocialUserDataOptions = {}) =>
  defineFeature("game-social-user-data", (r) => {
    r.describe(
      "GDPR (Art. 20 export / Art. 17 erasure) coverage for friendships, blocks and the `game-report` entity. Both `delete` and `anonymize` remove the player's friendships and blocks in both directions, the reports he filed and the reports about him. Requires `game-social` and `user-data-rights`.",
    );
    r.requires({ features: [GAME_SOCIAL_FEATURE, "user-data-rights"] });
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: GAME_REPORT_ENTITY_NAME,
      export: reportExportHook(options),
      delete: gameReportDeleteHook,
    });
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: GAME_FRIENDSHIP_ENTITY_NAME,
      export: gameFriendshipExportHook,
      delete: gameFriendshipDeleteHook,
    });
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: GAME_BLOCK_ENTITY_NAME,
      export: gameBlockExportHook,
      delete: gameBlockDeleteHook,
    });
  });

export const gameSocialUserDataFeature = createGameSocialUserDataFeature();
