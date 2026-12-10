// Drizzle-free schema-drift gate for the `kumiko/migrations` system.
//
// Replaces the drizzle-journal gate (schema-drift.ts). Validates two layers
// against the checked-in artifacts:
//
//   1. Migrations applied: every `kumiko/migrations/*.sql` has a row in
//      `_kumiko_migrations`. Applied-but-edited (checksum mismatch) is drift.
//   2. Tables exist: every table in `kumiko/migrations/.snapshot.json` exists.
//   3. Columns exist: every column the snapshot declares for an existing table
//      is present in the live schema. A migrated-but-incomplete table (snapshot
//      richer than the DB — e.g. a ride-along column the generator once missed)
//      would otherwise surface only as a runtime-500 on the first write.
//   4. Booted tables covered: with a snapshot, every table the booted features declare
//      (collectTableMetas, the generator's source) is in it. A tooling feature list that
//      differs from the boot (includeBundled) would otherwise leave tables out of the
//      generated schema unnoticed.
//
// Contract (unchanged from the legacy gate): boot VALIDATES only, never
// applies. Apply is the deploy-step `bun /app/kumiko.js schema apply` (runMigrationsFromDir).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { collectTableMetas } from "../db/collect-table-metas.ts";
import type { DbConnection } from "../db/connection.ts";
import type { EntityTableMeta } from "../db/entity-table-meta.ts";
import {
  describeUnversionedEventSchemaChanges,
  eventSchemaFingerprintsOf,
  findUnversionedEventSchemaChanges,
  type UnversionedEventSchemaChange,
} from "../db/event-schema-fingerprint.ts";
import { loadSnapshotJson } from "../db/migrate-generator.ts";
import { fetchAppliedMigrations, loadMigrationsFromDir } from "../db/migrate-runner.ts";
import { PRODUCTION_SCHEMA_COMMAND_HINT } from "../db/production-schema-command-hint.ts";
import { columnNamesOf, tableExists } from "../db/schema-inspection.ts";
import type { FeatureDefinition } from "../engine/types/index.ts";

const SNAPSHOT_FILENAME = ".snapshot.json";

export type ChecksumMismatch = {
  readonly id: string;
  readonly expected: string; // checksum recorded in _kumiko_migrations
  readonly actual: string; // checksum of the file on disk now
};

export type MissingColumns = {
  readonly table: string;
  readonly columns: readonly string[];
};

export type KumikoDriftReport = {
  readonly ok: boolean;
  readonly migrationsDirMissing: boolean;
  readonly pending: readonly string[];
  readonly checksumMismatches: readonly ChecksumMismatch[];
  readonly missingTables: readonly string[];
  readonly missingColumns: readonly MissingColumns[];
  /** Tables the booted features declare that the snapshot lacks. */
  readonly tablesMissingFromSnapshot: readonly string[];
  /** Events whose payload schema changed since the snapshot without a raised version. */
  readonly unversionedEventSchemas: readonly UnversionedEventSchemaChange[];
};

export class SchemaDriftError extends Error {
  readonly report: KumikoDriftReport;
  constructor(message: string, report: KumikoDriftReport) {
    super(message);
    this.name = "SchemaDriftError";
    this.report = report;
  }
}

export async function detectKumikoDrift(
  db: DbConnection,
  migrationsDir: string,
  bootedFeatures?: readonly FeatureDefinition[],
): Promise<KumikoDriftReport> {
  // A missing dir is drift, not "no migrations": an image that lost kumiko/migrations
  // would otherwise boot against an unmigrated DB. Apps without migrations pass
  // `migrations: false`. Reported instead of letting readdirSync throw a bare ENOENT.
  if (!existsSync(migrationsDir)) {
    return {
      ok: false,
      migrationsDirMissing: true,
      pending: [],
      checksumMismatches: [],
      missingTables: [],
      missingColumns: [],
      tablesMissingFromSnapshot: [],
      unversionedEventSchemas: [],
    };
  }
  const local = loadMigrationsFromDir(migrationsDir);
  // A fresh database may not have the tracking table because `bun /app/kumiko.js schema apply`
  // has never run. Treat that as no applied migrations, so all local migrations are
  // pending rather than reporting an error.
  const trackingExists = await tableExists(db, "_kumiko_migrations");
  const applied = trackingExists
    ? new Map((await fetchAppliedMigrations(db)).map((a) => [a.id, a.checksum] as const))
    : new Map<string, string>();

  const pending: string[] = [];
  const checksumMismatches: ChecksumMismatch[] = [];
  for (const m of local) {
    const appliedChecksum = applied.get(m.id);
    if (appliedChecksum === undefined) {
      pending.push(m.id);
    } else if (appliedChecksum !== m.checksum) {
      checksumMismatches.push({ id: m.id, expected: appliedChecksum, actual: m.checksum });
    }
  }

  // Layer 2 — tables from the latest snapshot must exist. No snapshot (app
  // hasn't generated one yet) → skip table-existence, the migrations-applied
  // layer still gates.
  const snapshot = loadSnapshotJson(join(migrationsDir, SNAPSHOT_FILENAME));
  const missingTables: string[] = [];
  const missingColumns: MissingColumns[] = [];
  let tablesMissingFromSnapshot: readonly string[] = [];
  let unversionedEventSchemas: readonly UnversionedEventSchemaChange[] = [];
  if (snapshot) {
    if (bootedFeatures !== undefined) {
      unversionedEventSchemas = findUnversionedEventSchemaChanges(
        snapshot.eventSchemas,
        eventSchemaFingerprintsOf(bootedFeatures),
      );
    }
    if (bootedFeatures !== undefined) {
      const inSnapshot = new Set(snapshot.tables.map((t) => t.tableName));
      tablesMissingFromSnapshot = collectTableMetas(bootedFeatures)
        .map((meta) => meta.tableName)
        .filter((name) => !inSnapshot.has(name));
    }
    const existence = await Promise.all(
      snapshot.tables.map((t) => tableExists(db, t.tableName).then((exists) => ({ t, exists }))),
    );
    const present: EntityTableMeta[] = [];
    for (const { t, exists } of existence) {
      if (exists) present.push(t);
      else missingTables.push(t.tableName);
    }
    // Layer 3 — column-diff for tables that DO exist.
    const columnChecks = await Promise.all(
      present.map((t) =>
        columnNamesOf(db, t.tableName).then((live) => ({
          table: t.tableName,
          columns: t.columns.map((c) => c.name).filter((n) => !live.has(n)),
        })),
      ),
    );
    for (const c of columnChecks) if (c.columns.length > 0) missingColumns.push(c);
  }

  return {
    migrationsDirMissing: false,
    ok:
      pending.length === 0 &&
      checksumMismatches.length === 0 &&
      missingTables.length === 0 &&
      missingColumns.length === 0 &&
      tablesMissingFromSnapshot.length === 0 &&
      unversionedEventSchemas.length === 0,
    pending,
    checksumMismatches,
    missingTables,
    missingColumns,
    tablesMissingFromSnapshot,
    unversionedEventSchemas,
  };
}

export function formatKumikoDriftReport(report: KumikoDriftReport): string {
  if (report.ok) return "Schema is current.";
  const lines: string[] = ["Schema drift detected:"];
  if (report.migrationsDirMissing) {
    lines.push("  migrations directory is missing — kumiko/migrations/ must be part of the image.");
  }
  if (report.pending.length > 0) {
    lines.push(`  ${report.pending.length} unapplied migration(s):`);
    for (const id of report.pending) lines.push(`    - ${id}`);
  }
  if (report.checksumMismatches.length > 0) {
    lines.push(`  ${report.checksumMismatches.length} edited-after-apply migration(s):`);
    for (const m of report.checksumMismatches) {
      lines.push(`    - ${m.id}: db ${m.expected.slice(0, 12)}…, file ${m.actual.slice(0, 12)}…`);
    }
  }
  if (report.missingTables.length > 0) {
    lines.push(`  ${report.missingTables.length} missing table(s):`);
    for (const t of report.missingTables) lines.push(`    - ${t}`);
  }
  if (report.missingColumns.length > 0) {
    const count = report.missingColumns.reduce((n, m) => n + m.columns.length, 0);
    lines.push(`  ${count} missing column(s):`);
    for (const m of report.missingColumns) {
      lines.push(`    - ${m.table}: ${m.columns.join(", ")}`);
    }
  }
  if (report.tablesMissingFromSnapshot.length > 0) {
    lines.push(
      `  ${report.tablesMissingFromSnapshot.length} booted table(s) missing from the snapshot:`,
    );
    for (const t of report.tablesMissingFromSnapshot) lines.push(`    - ${t}`);
  }
  if (report.unversionedEventSchemas.length > 0) {
    lines.push(...describeUnversionedEventSchemaChanges(report.unversionedEventSchemas));
  }
  return [...lines, "", ...driftRemediationLines(report)].join("\n");
}

// Remediation depends on the cause: `bun kumiko-schema apply` handles only pending
// migrations. A checksum mismatch causes MigrationChecksumMismatchError during
// apply, and baseline's ON CONFLICT DO NOTHING leaves it in alreadyTracked.
// A missing table with no pending migration was deleted after apply and cannot be
// restored by apply.
function driftRemediationLines(report: KumikoDriftReport): string[] {
  const lines: string[] = [];
  if (report.migrationsDirMissing) {
    lines.push("Ship kumiko/migrations/ in the image, point migrations.dir at it, or pass");
    lines.push("`migrations: false` if the app manages its schema itself.");
  }
  if (report.pending.length > 0) {
    lines.push("Run 'bun kumiko-schema apply' to apply the pending migration(s).");
  }
  if (report.checksumMismatches.length > 0) {
    lines.push("Revert the edited migration file(s) to their applied content, or hand-correct");
    lines.push("the checksum in _kumiko_migrations — 'bun kumiko-schema apply' cannot resolve a");
    lines.push("checksum mismatch.");
  }
  if (report.missingTables.length > 0 && report.pending.length === 0) {
    lines.push("Missing table(s) without pending migration(s) — table was dropped after apply.");
    lines.push("Restore from backup, or generate a new migration that re-creates the table.");
  }
  if (report.missingColumns.length > 0) {
    lines.push("Missing column(s) — the live table predates a richer snapshot (e.g. a");
    lines.push("ride-along column the generator now emits). Run 'bun kumiko-schema generate' to");
    lines.push(
      "produce an ALTER-TABLE migration for the new column(s), then 'bun kumiko-schema apply'.",
    );
  }
  if (report.tablesMissingFromSnapshot.length > 0) {
    lines.push("Booted features declare tables the generated schema lacks — kumiko.config.ts");
    lines.push("includeBundled/feature list differs from the boot; run 'kumiko schema generate'.");
  }
  if (report.pending.length > 0 || report.missingColumns.length > 0) {
    lines.push(PRODUCTION_SCHEMA_COMMAND_HINT);
  }
  return lines;
}

/** Throws SchemaDriftError with a human-readable message when the DB is not
 *  current with the checked-in kumiko/migrations. */
export async function assertKumikoSchemaCurrent(
  db: DbConnection,
  migrationsDir: string,
  bootedFeatures?: readonly FeatureDefinition[],
): Promise<void> {
  const report = await detectKumikoDrift(db, migrationsDir, bootedFeatures);
  if (!report.ok) throw new SchemaDriftError(formatKumikoDriftReport(report), report);
}
