import type { ParentVisibilityOption } from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import { executeRawQueryRead } from "../db/queries/raw-sql.ts";
import type { WhereObject } from "../db/query.ts";
import { shiftParams } from "../engine/ownership.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/identifiers.ts";
import type { SessionUser, TenantId } from "../engine/types/index.ts";
import { ArchivedStreamError } from "../event-store/errors.ts";
import { getStreamVersion, isStreamArchived } from "../event-store/index.ts";
import type { ExecutorContext, Table } from "./event-store-executor-context.ts";
import { coerceAndRehydrateRow } from "./event-store-executor-read-rows.ts";
import { isFrameworkSystemUser } from "./lock-guard.ts";
import { withGlobalParentHosts } from "./parent-ref-global-hosts.ts";
import { resolveReadOwnership } from "./read-ownership.ts";
import { quoteIdent } from "./sql-identifier.ts";
import { toSnakeCase } from "./table-builder.ts";
import { extractTableInfo } from "./table-info.ts";
import { columnHandleName, schemaTableName } from "./table-introspection.ts";
import type { TenantDb } from "./tenant-db.ts";
import { isGlobalTenancyTable, tenantDbRunnerForTable } from "./tenant-db-runner.ts";

type RowOwnershipFilter =
  { kind: "pass" } | { kind: "sql"; sqlText: string; params: readonly unknown[] };

// Selects the stream's MAX(version) and archive flag next to the row; pushes its two params.
function streamStateColumns(params: unknown[], id: EntityId, streamTenant: TenantId): string {
  params.push(String(id), streamTenant);
  const aggregateIdx = params.length - 1;
  const tenantIdx = params.length;
  return (
    `(SELECT MAX("version") FROM "kumiko_events" WHERE "aggregate_id" = $${aggregateIdx} ` +
    `AND "tenant_id" = $${tenantIdx}) AS "__streamVersion", ` +
    `EXISTS(SELECT 1 FROM "kumiko_archived_streams" a WHERE a."tenant_id" = $${tenantIdx} ` +
    `AND a."aggregate_id" = $${aggregateIdx}) AS "__streamArchived"`
  );
}

export function executorRowLoading(
  table: Table,
  entity: EntityDefinition,
  decryptForRead: ExecutorContext["decryptForRead"],
) {
  const softDelete = entity.softDelete ?? false;

  const idFilter: ExecutorContext["idFilter"] = (id) => {
    const filter: WhereObject = { id };
    if (softDelete && table["isDeleted"]) filter["isDeleted"] = false;
    return filter;
  };

  // Archive guard for the CRUD write paths. Archived streams are read-only —
  // ctx.events.append (append-event-core) already enforces this, but the
  // executor appends directly via append() and getStreamVersion() ignores
  // the archive flag, so without this check a PATCH/DELETE on an archived
  // entity would silently land an event and break the read-only contract
  // (loadAggregate returns [] for the same stream). Throws ArchivedStreamError
  // to mirror the appendEvent path exactly — same 500 + rolled-back tx.
  // Creates skip this: a fresh UUID can't be archived, and a deterministic-id
  // re-create onto an archived stream collides on the unique index →
  // version_conflict, which already blocks the write.
  const assertStreamWritable: ExecutorContext["assertStreamWritable"] = async (
    db,
    id,
    tenantId,
  ) => {
    if (await isStreamArchived(tenantDbRunnerForTable(db, table), tenantId, String(id))) {
      throw new ArchivedStreamError(tenantId, String(id));
    }
  };

  // Tenant filter + idFilter + ownership predicate as raw SQL, mirroring what
  // TenantDb.fetchOne/readWhere add. idFilter only yields `id` and a boolean
  // `isDeleted`, so no null/IS NULL branch is needed.
  function buildRawIdWhere(
    db: TenantDb,
    idWhere: WhereObject,
    ownership: RowOwnershipFilter,
  ): { whereParts: string[]; params: unknown[] } {
    const colSql = (field: string): string =>
      quoteIdent(columnHandleName(table, field) ?? toSnakeCase(field));
    const whereParts: string[] = [];
    const params: unknown[] = [];
    if (table["tenantId"] !== undefined && db.mode === "tenant") {
      params.push(db.tenantId, SYSTEM_TENANT_ID);
      whereParts.push(`${colSql("tenantId")} IN ($${params.length - 1}, $${params.length})`);
    }
    for (const [field, value] of Object.entries(idWhere)) {
      if (typeof value === "boolean") {
        whereParts.push(`${colSql(field)} = ${value ? "TRUE" : "FALSE"}`);
      } else {
        params.push(value);
        whereParts.push(`${colSql(field)} = $${params.length}`);
      }
    }
    if (ownership.kind === "sql") {
      const shifted = shiftParams(ownership, params.length);
      whereParts.push(shifted.sqlText);
      params.push(...shifted.params);
    }
    return { whereParts, params };
  }

  // `selectList` may push further params; they are numbered after the WHERE ones.
  async function selectRow(
    db: TenantDb,
    idWhere: WhereObject,
    ownership: RowOwnershipFilter,
    selectList: (params: unknown[]) => string,
  ): Promise<Record<string, unknown> | undefined> {
    const tableName = String(schemaTableName(table));
    const { whereParts, params } = buildRawIdWhere(db, idWhere, ownership);
    const columns = selectList(params);
    const rows = await executeRawQueryRead<Record<string, unknown>>(
      tenantDbRunnerForTable(db, table),
      `SELECT ${columns} FROM ${quoteIdent(tableName)} WHERE ${whereParts.join(" AND ")} LIMIT 1`,
      params,
    );
    return rows[0];
  }

  async function resolveRowOwnership(
    id: EntityId,
    user: SessionUser,
    db: TenantDb,
    parentVisibility: ParentVisibilityOption | undefined,
  ) {
    const gate = { includeDeleted: false, narrowTypes: undefined };
    return resolveReadOwnership(
      { entity, table },
      String(schemaTableName(table)),
      user,
      db,
      await withGlobalParentHosts({ entity, table }, user, db, parentVisibility, gate, {
        kind: "row",
        rowId: id,
      }),
      gate,
    );
  }

  // Same read predicate detail applies (access.read plus the parent-ref gate), evaluated
  // for one row. The row's own isDeleted is not filtered because restore targets a
  // soft-deleted row; includeDeleted below only concerns the parent host. Writers use it
  // to treat an unreadable row as nonexistent.
  const isRowReadable: ExecutorContext["isRowReadable"] = async (
    id,
    user,
    db,
    parentVisibility,
  ) => {
    const ownership = await resolveRowOwnership(id, user, db, parentVisibility);
    if (ownership.kind === "pass") return true;
    if (ownership.kind === "empty") return false;
    return (await selectRow(db, { id }, ownership, () => `1 AS "__readable"`)) !== undefined;
  };

  // One row read; row.version follows the stream, unlike the write snapshot, which also covers rows seeded without events.
  const loadDetailRow: ExecutorContext["loadDetailRow"] = async (db, idWhere, ownership) => {
    if (ownership.kind === "empty") return null;
    return (await selectRow(db, idWhere, ownership, () => "*")) ?? null;
  };

  // Row, MAX(version) and the archive flag in ONE statement: separate reads let a writer
  // commit in between, so the append would run on a stale row and a version read after
  // preSave. row.version can't stand in for MAX(version) — raw-seeded/legacy rows carry a
  // default version with no matching events.
  const loadWriteSnapshot: ExecutorContext["loadWriteSnapshot"] = async (db, id, user, options) => {
    let ownership: Awaited<ReturnType<typeof resolveRowOwnership>> = { kind: "pass" };
    if (!isFrameworkSystemUser(user)) {
      ownership = await resolveRowOwnership(id, user, db, options.parentVisibility);
      if (ownership.kind === "empty") return { row: null };
    }
    // kumiko_events has no system-read policy: a tenant-scope statement cannot see the
    // system-tenant events of a systemStream entity on a non-global table.
    const inlineStreamState = !(entity.systemStream === true && !isGlobalTenancyTable(table));
    const first = await selectRow(
      db,
      options.includeDeleted ? { id } : idFilter(id),
      ownership,
      (params) =>
        inlineStreamState ? `*, ${streamStateColumns(params, id, options.streamTenant)}` : "*",
    );
    if (!first) return { row: null };
    const { __streamVersion, __streamArchived, ...rawRow } = first;
    let streamVersion = Number(__streamVersion ?? 0);
    let archived = __streamArchived === true;
    if (!inlineStreamState) {
      const runner = tenantDbRunnerForTable(db, table);
      streamVersion = await getStreamVersion(runner, String(id), options.streamTenant);
      archived = await isStreamArchived(runner, options.streamTenant, String(id));
    }
    const row = await decryptForRead(
      coerceAndRehydrateRow(rawRow, extractTableInfo(table), entity),
    );
    return { row, rawRow, streamVersion, archived };
  };

  return { idFilter, assertStreamWritable, isRowReadable, loadDetailRow, loadWriteSnapshot };
}
