import type { StoreTableOptions } from "@cosmicdrift/kumiko-types/feature";
import type { EntityTableMeta } from "../db/entity-table-meta.ts";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_UI_EXTENSION_RULES } from "./boot-validator/definition-ui-extensions-rules.ts";
import type { FeatureBuilderState } from "./feature-builder-state.ts";
import { isKebabSegment } from "./qualified-name.ts";

export function buildStoreTableMethods(state: FeatureBuilderState, name: string) {
  return {
    storeTable(meta: EntityTableMeta, options: StoreTableOptions): void {
      // Name comes from the meta itself — apps already give the table a
      // name when calling defineUnmanagedTable, no need to repeat it.
      const tableName = meta.tableName;
      assertStoreTableName(state, name, tableName);
      assertStoreTableBypass(name, meta, options);
      state.storeTables[tableName] = {
        name: tableName,
        meta,
        reason: options.reason,
        ...(options.piiEncryptedOnWrite && { piiEncryptedOnWrite: true }),
      };
    },
  };
}

function assertStoreTableName(
  state: FeatureBuilderState,
  featureName: string,
  tableName: string,
): void {
  // tableName is snake_case (Postgres convention); this only guards against broken input.
  if (!isKebabSegment(tableName.replace(/_/g, "-"))) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableNameInvalid, {
      message:
        `[Feature ${featureName}] Store-table name "${tableName}" must be a ` +
        `valid identifier (lowercase letters, digits, underscores; start with a letter).`,
    });
  }
  if (state.storeTables[tableName]) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableDuplicate, {
      message:
        `[Feature ${featureName}] r.storeTable("${tableName}") already registered. ` +
        `Store-table names must be unique per feature.`,
    });
  }
  // `read_` is reserved for r.entity()/r.projection() (managed, event-sourced,
  // rebuildable). storeTable is the unmanaged direct-write escape hatch — the
  // prefix must say so.
  if (tableName.startsWith("read_")) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableReadPrefixReserved, {
      message:
        `[Feature ${featureName}] r.storeTable("${tableName}"): the "read_" prefix is reserved ` +
        `for managed r.entity()/r.projection() tables. Pick an unprefixed name or a ` +
        `distinct prefix (e.g. "store_${tableName.slice("read_".length)}").`,
    });
  }
  // `kumiko_` belongs to the framework's own tables (events, snapshots, cursors). defineUnmanagedTable
  // rejects it, but a plain literal meta skips that factory.
  if (tableName.startsWith("kumiko_")) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableFrameworkPrefixReserved, {
      message:
        `[Feature ${featureName}] r.storeTable("${tableName}"): the "kumiko_" prefix is reserved ` +
        `for framework tables. Pick an unprefixed name or a distinct prefix (e.g. "store_").`,
    });
  }
}

function assertStoreTableBypass(
  featureName: string,
  meta: EntityTableMeta,
  options: StoreTableOptions,
): void {
  // meta.source must agree with the r.storeTable() escape hatch, or the
  // migrate-generator treats schema drift on this table as safe to
  // DROP+rebuild-from-events — wiping direct-write data with no events
  // to replay it from.
  if (meta.source !== "unmanaged") {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableMetaNotUnmanaged, {
      message:
        `[Feature ${featureName}] r.storeTable("${meta.tableName}") was given an EntityTableMeta with ` +
        `source: "${meta.source}". r.storeTable() requires source: "unmanaged" (via ` +
        `defineUnmanagedTable(), or deriveEntityTableMeta(..., { source: "unmanaged" })) — ` +
        `otherwise the migration generator will treat schema drift on this table as safe ` +
        `to DROP+rebuild, wiping any direct-write data.`,
    });
  }
  // An empty reason would defeat the audit trail that justifies the bypass.
  if (typeof options.reason !== "string" || options.reason.trim().length === 0) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableReasonMissing, {
      message:
        `[Feature ${featureName}] r.storeTable("${meta.tableName}"): options.reason must be a ` +
        `non-empty string. The reason justifies the audit-trail bypass — ` +
        `if you can't write one, declare data via r.entity() instead.`,
    });
  }
}
