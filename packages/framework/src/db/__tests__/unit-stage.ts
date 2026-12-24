import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ColumnMeta,
  EntityTableMeta,
} from "@cosmicdrift/kumiko-types/entity-table-meta-types";
import type { EscapeHatchReporter } from "@cosmicdrift/kumiko-types/handlers";
import { createTextField } from "../../engine/factories.ts";
import type { OwnershipClause } from "../../engine/ownership.ts";
import type { SessionUser } from "../../engine/types/index.ts";
import { diffSnapshots, renderMigrationSql, snapshotFromMetas } from "../migrate-generator.ts";
import { replayMigrationsDir } from "../replay-migration-sql.ts";
import type { TableInfo } from "../table-info.ts";
import { brandWritable } from "../table-introspection.ts";
import type { TenantDb } from "../tenant-db.ts";

// Building blocks of the tests without a database; db-stage.ts holds those with one.

const testFixture = { personal: false, reason: "test_fixture" } as const;
export const plainText = createTextField(testFixture);
export const requiredText = createTextField({ ...testFixture, required: true });
export const encryptedText = createTextField({ ...testFixture, encrypted: true });

export const idColumn = {
  name: "id",
  pgType: "uuid",
  notNull: true,
  primaryKey: true,
} as const satisfies ColumnMeta;
export const tenantColumn = {
  name: "tenant_id",
  pgType: "uuid",
  notNull: true,
} as const satisfies ColumnMeta;

/** An unmanaged table without indexes: the id column, then `columns`. */
export function tableMeta(
  tableName: string,
  columns: readonly ColumnMeta[] = [],
  overrides: Partial<EntityTableMeta> = {},
) {
  return brandWritable<EntityTableMeta>({
    tableName,
    source: "unmanaged",
    indexes: [],
    columns: [idColumn, ...columns],
    ...overrides,
  });
}

/** The migration that turns `prev` into `next`. */
export function migrationSql(prev: EntityTableMeta, next: EntityTableMeta): string {
  const diff = diffSnapshots(snapshotFromMetas([prev]), snapshotFromMetas([next]));
  return renderMigrationSql(diff, { name: "step", sequenceNumber: 2 });
}

export function withTempDir<Result>(run: (dir: string) => Result): Result {
  const dir = mkdtempSync(join(tmpdir(), "kumiko-db-test-"));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The schema after one migration file per argument: 0001_step, 0002_step, ... */
export function replayOf(...migrations: string[]) {
  return withTempDir((dir) => {
    migrations.forEach((sql, index) => {
      writeFileSync(join(dir, `000${index + 1}_step.sql`), sql);
    });
    return replayMigrationsDir(dir);
  });
}

/** Column types of a table that exists only as this answer. */
export function probeInfo(
  pgTypes: Record<string, string>,
  bigintJsMode?: "number" | "bigint",
): TableInfo {
  return {
    name: "probe",
    columnOf: (field) => field,
    pgTypeOf: (column) => pgTypes[column],
    bigintJsModeOf: () => bigintJsMode,
    fieldOf: (column) => column,
    hasColumn: () => true,
  };
}

/** A runner no statement may reach: a guard has to reject before the SQL. */
export const unusedRunner = {
  unsafe: async () => {
    throw new Error("unsafe must not be reached in this test");
  },
  begin: async () => {
    throw new Error("begin must not be reached in this test");
  },
};

/** Answers every statement with `rows` and keeps what it was sent. */
export function recordingRunner(rows: readonly unknown[] = []) {
  const statements: { sql: string; params: readonly unknown[] }[] = [];
  const db = {
    ...unusedRunner,
    unsafe: async (sql: string, params: readonly unknown[] = []) => {
      statements.push({ sql, params });
      return Object.assign([...rows], { count: rows.length });
    },
  };
  return { db, statements };
}

/** Collects the audit entries an escape hatch writes. */
export function recordingReporter() {
  const reports: Parameters<EscapeHatchReporter>[] = [];
  const report: EscapeHatchReporter = (...entry) => {
    reports.push(entry);
  };
  return { report, reports };
}

export const CLAUSE_TENANT = "11111111-1111-4111-8111-111111111111";

export function clauseUser(role: string): SessionUser {
  const id = "22222222-2222-4222-8222-222222222222";
  return { id, tenantId: CLAUSE_TENANT, roles: [role], claims: {} };
}

// Only `mode` and `tenantId` are read by the clause builders.
export const clauseDb = (mode: TenantDb["mode"]) =>
  ({ mode, tenantId: CLAUSE_TENANT }) as unknown as TenantDb;

export function sqlOf(clause: OwnershipClause) {
  if (clause.kind !== "sql") throw new Error(`expected sql, got ${clause.kind}`);
  return clause;
}
