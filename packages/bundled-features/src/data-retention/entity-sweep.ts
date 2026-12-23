import type { KmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import {
  type DbRunner,
  type SchemaTable,
  selectMany,
  type TenantDb,
  type WhereObject,
} from "@cosmicdrift/kumiko-framework/db";
import type {
  EntityDefinition,
  EntityId,
  Registry,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { FileContext, SingleFileHolder } from "@cosmicdrift/kumiko-framework/files";
import type { SearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import type { Instant } from "./keep-for.ts";
import type { RetentionCleanupSkip } from "./run-retention-cleanup.ts";

// batchLimit counts successes, so rows that keep failing are paged past. This bounds the time one
// entity may spend in row operations, so a slow failing backend cannot keep a run busy for hours.
const ENTITY_TIME_BUDGET_MS = 60_000;

export type TimeBudget = {
  /** Returns undefined without starting the work once the budget is spent. */
  readonly run: <T>(work: () => Promise<T>) => Promise<T | undefined>;
  readonly wasCutShort: () => boolean;
};

export const UNLIMITED_TIME_BUDGET: TimeBudget = {
  run: (work) => work(),
  wasCutShort: () => false,
};

// Only the row operations are charged, not the scan: a long scan over already-anonymized rows must
// not use up the budget before the first pending row is reached.
export function createTimeBudget(clock: () => Instant): TimeBudget {
  let spentMs = 0;
  let cutShort = false;
  return {
    async run(work) {
      if (spentMs >= ENTITY_TIME_BUDGET_MS) {
        cutShort = true;
        return undefined;
      }
      const startedAt = clock();
      try {
        return await work();
      } finally {
        spentMs += clock().since(startedAt).total("millisecond");
      }
    },
    wasCutShort: () => cutShort,
  };
}

// What one run needs to work on the rows of one entity.
export type EntitySweep = {
  readonly db: DbRunner;
  readonly registry: Registry;
  readonly table: SchemaTable;
  readonly entity: EntityDefinition;
  readonly entityName: string;
  readonly tenantId: TenantId;
  readonly systemUser: SessionUser;
  readonly tdb: TenantDb;
  readonly kms: KmsAdapter | undefined;
  readonly files: FileContext | undefined;
  readonly searchAdapter: SearchAdapter | undefined;
  readonly fileHolders: readonly SingleFileHolder[];
  readonly skipped: RetentionCleanupSkip[];
  readonly batchLimit: number;
  readonly budget: TimeBudget;
};

export function reportSkipOncePerEntity(
  skipped: RetentionCleanupSkip[],
  entityName: string,
  reason: RetentionCleanupSkip["reason"],
): void {
  const alreadyReported = skipped.some(
    (skip) => skip.entityName === entityName && skip.reason === reason,
  );
  if (!alreadyReported) skipped.push({ entityName, reason });
}

export type RowPage = {
  readonly db: DbRunner;
  readonly table: SchemaTable;
  readonly where: WhereObject;
  readonly batchLimit: number;
  readonly budget: TimeBudget;
};

// id-cursor paging: rows whose op fails or is skipped stay matched by the where, so an unordered
// limit-page would fetch the same stuck rows every run. batchLimit bounds the successes.
export async function countSucceededRows<TRow>(
  { db, table, where, batchLimit, budget }: RowPage,
  idOf: (row: TRow) => EntityId,
  op: (id: EntityId, row: TRow) => Promise<{ readonly isSuccess: boolean } | undefined>,
): Promise<number> {
  let count = 0;
  let cursor: EntityId | null = null;
  while (count < batchLimit && !budget.wasCutShort()) {
    const pageWhere: WhereObject = cursor === null ? where : { ...where, id: { gt: cursor } };
    const rows = await selectMany<TRow>(db, table, pageWhere, {
      limit: batchLimit,
      orderBy: { col: "id" },
    });
    if (rows.length === 0) break;
    for (const row of rows) {
      const id = idOf(row);
      cursor = id;
      const res = await op(id, row);
      if (res?.isSuccess) count++;
      if (count >= batchLimit || budget.wasCutShort()) break;
    }
  }
  return count;
}

export async function purgeMatchingRows(
  page: RowPage,
  op: (id: EntityId) => Promise<{ readonly isSuccess: boolean }>,
): Promise<number> {
  return countSucceededRows<{ id: EntityId }>(
    page,
    (row) => row.id,
    (id) => page.budget.run(() => op(id)),
  );
}
