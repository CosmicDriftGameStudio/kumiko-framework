import type { FeatureDefinition } from "../engine/types/index.ts";
import { collectTableMetas } from "./collect-table-metas.ts";
import type { EntityTableMeta } from "./entity-table-meta.ts";
import { isRetiredFrameworkTable } from "./retired-framework-tables.ts";

// The prefix only picks which boot-check message a table gets; both groups still throw, and a second
// framework table list would be one more source to maintain.
// Event store and pipeline state (kumiko_events, kumiko_projections, ...) are created by framework
// boot, not by `schema generate`, so no feature declares them.
const FRAMEWORK_TABLE_PREFIX = "kumiko_";

export function isLiveFrameworkTable(tableName: string): boolean {
  return tableName.startsWith(FRAMEWORK_TABLE_PREFIX) && !isRetiredFrameworkTable(tableName);
}

export type KnownTables = {
  readonly has: (tableName: string) => boolean;
  // Tables classified `systemRowsReadable`: exactly these carry the system-tenant read policy.
  readonly readsSystemRows: (tableName: string) => boolean;
};

// Same source as `kumiko schema generate`: a tenant table that is not listed here has no owner left.
export function knownTablesOf(features: readonly FeatureDefinition[]): KnownTables {
  return knownTablesOfMetas(() => collectTableMetas(features));
}

export function knownTablesOfMetas(collect: () => readonly EntityTableMeta[]): KnownTables {
  // Lazy: a healthy boot finds no unprotected table and never asks, so it skips collecting metas.
  let metas: ReadonlyMap<string, EntityTableMeta> | undefined;
  const metaOf = (tableName: string) => {
    metas ??= new Map(collect().map((meta) => [meta.tableName, meta]));
    return metas.get(tableName);
  };
  return {
    has: (tableName) => metaOf(tableName) !== undefined || isLiveFrameworkTable(tableName),
    readsSystemRows: (tableName) => metaOf(tableName)?.systemRowsReadable === true,
  };
}
