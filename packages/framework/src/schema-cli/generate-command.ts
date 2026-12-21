import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  describeUnfingerprintableEvents,
  describeUnversionedEventSchemaChanges,
  eventSchemaFingerprintsOf,
  findVouchedEventSchemaChanges,
  hasEventSchemaChanges,
} from "../db/event-schema-fingerprint.ts";
import { generateMigration, writeSnapshotJson } from "../db/index.ts";
import {
  assertValidMigrationName,
  hasEntityEventVersionChanges,
  hasNoSchemaChanges,
  type UnversionedEntityRename,
} from "../db/migrate-generator.ts";
import { readMigrationSqlTexts } from "../db/migrate-runner.ts";
import { rebuildTablesFromDiff, writeRebuildMarker } from "../db/rebuild-marker.ts";
import {
  describeThrown,
  loadPreviousSnapshot,
  loadSchemaModOrReport,
  nextSequenceNumber,
  type SchemaCliContext,
  type SchemaCliOut,
  SNAPSHOT_FILENAME,
} from "./shared.ts";
import { featureDefinitionsOf } from "./validate-boot-input.ts";

const GENERATE_USAGE = "  Usage: schema generate <name> [--accept-event-schemas]";
const ACCEPT_EVENT_SCHEMAS_FLAG = "--accept-event-schemas";

type GenerateNameResult =
  | { readonly kind: "exit"; readonly code: number }
  | { readonly kind: "name"; readonly name: string; readonly acceptEventSchemas: boolean };

function parseGenerateName(ctx: SchemaCliContext): GenerateNameResult {
  const { argv, out } = ctx;
  const name = argv[1];
  if (name === "--help" || name === "-h") {
    out.log(GENERATE_USAGE);
    return { kind: "exit", code: 0 };
  }
  if (!name) {
    out.err(GENERATE_USAGE);
    return { kind: "exit", code: 1 };
  }
  // name lands unescaped in `${seq}_${name}.sql` (generateMigration) —
  // shared allowlist blocks flag-like names, path traversal, and
  // ENAMETOOLONG-length names.
  try {
    assertValidMigrationName(name);
  } catch (e) {
    out.err(`  ${describeThrown(e)}`);
    out.err(GENERATE_USAGE);
    return { kind: "exit", code: 1 };
  }
  // Trailing args (e.g. a typo'd `--dry-run` — there is no such flag) were
  // silently ignored and the migration got written anyway. Reject them
  // before any IO instead of pretending they did something.
  const unrecognized = argv.slice(2).filter((arg) => arg !== ACCEPT_EVENT_SCHEMAS_FLAG);
  if (unrecognized.length > 0) {
    out.err(`  Unrecognized argument(s): ${unrecognized.join(" ")}`);
    out.err(GENERATE_USAGE);
    return { kind: "exit", code: 1 };
  }
  return { kind: "name", name, acceptEventSchemas: argv.includes(ACCEPT_EVENT_SCHEMAS_FLAG) };
}

type GeneratedMigration = ReturnType<typeof generateMigration>;

function writeMigrationFiles(
  migrationsDir: string,
  snapshotPath: string,
  result: GeneratedMigration,
): void {
  if (!existsSync(migrationsDir)) mkdirSync(migrationsDir, { recursive: true });
  writeFileSync(join(migrationsDir, result.filename), result.sqlContent);
  writeSnapshotJson(snapshotPath, result.snapshot);
}

function reportGeneratedMigration(
  out: SchemaCliOut,
  result: GeneratedMigration,
  rebuildTables: readonly string[],
): void {
  out.log("");
  out.log(`  ✓ ${result.filename}`);
  out.log(
    `    new tables: ${result.diff.newTables.length}, changed: ${result.diff.changedTables.length}, dropped: ${result.diff.droppedTables.length}, retired framework tables dropped: ${result.retiredDrops.length}, row level security changes: ${result.rowLevelSecurityChanges.length}`,
  );
  if (rebuildTables.length > 0) {
    out.log(
      `    rebuild-marker: ${result.filename.replace(/\.sql$/, ".rebuild.json")} (${rebuildTables.length} table(s))`,
    );
  }
  out.log("");
  out.log("  Review, hand-edit if needed, then git add + commit. Apply via: schema apply");
  out.log("");
}

function reportUnversionedEntityRenames(
  out: SchemaCliOut,
  renames: readonly UnversionedEntityRename[],
): void {
  out.err(
    "  ✗ entity columns dropped and added without a raised eventVersion; no migration file written.",
  );
  for (const rename of renames) {
    out.err(
      `    ${rename.tableName}: drops ${rename.droppedColumns.join(", ")}, adds ${rename.newColumns.join(", ")}`,
    );
  }
  out.err(
    "    A rebuild skips event payload keys that are no longer fields, so renamed values would be lost.",
  );
  out.err(
    "    Rename: raise eventVersion on the entity and add an eventMigrations step that maps the old field to the new one.",
  );
  out.err(
    "    Unrelated drop and add: generate them as two migrations (docs/guides/expand-contract-managed-projections.md).",
  );
}

function reportRemovedSoftDeletes(out: SchemaCliOut, tableNames: readonly string[]): void {
  out.err(`  ! softDelete removed from: ${tableNames.join(", ")}`);
  out.err(
    "    Old deleted events carry no `hard` flag, so the next rebuild turns every historical soft delete into a hard delete and skips the restores.",
  );
  out.err(
    "    Keep softDelete, or archive the affected streams first; the migration is still generated.",
  );
}

function reportUnfingerprintableEvents(
  out: SchemaCliOut,
  fingerprinted: ReturnType<typeof eventSchemaFingerprintsOf>,
): void {
  for (const line of describeUnfingerprintableEvents(fingerprinted.unfingerprintable)) {
    out.err(line);
  }
}

function reportNoSchemaChanges({
  out,
  snapshotPath,
  prevSnapshot,
  result,
}: {
  readonly out: SchemaCliOut;
  readonly snapshotPath: string;
  readonly prevSnapshot: ReturnType<typeof loadPreviousSnapshot>;
  readonly result: GeneratedMigration;
}): void {
  out.log("  No schema changes detected — no new migration file written.");
  if (hasEntityEventVersionChanges(prevSnapshot, result.snapshot)) {
    writeSnapshotJson(snapshotPath, result.snapshot);
    out.log("  Entity eventVersion changed — .snapshot.json updated, commit it.");
  } else if (
    prevSnapshot !== null &&
    hasEventSchemaChanges(prevSnapshot.eventSchemas, result.snapshot.eventSchemas)
  ) {
    writeSnapshotJson(snapshotPath, result.snapshot);
    out.log("  Event schema fingerprints changed — .snapshot.json updated, commit it.");
  }
}

function acceptOrRefuseEventSchemaChanges(
  out: SchemaCliOut,
  result: GeneratedMigration,
  accept: boolean,
): boolean {
  const changes = result.unversionedEventSchemaChanges;
  if (changes.length === 0) return true;
  if (accept) {
    for (const change of changes) {
      out.log(
        `  ! accepted event schema: ${change.eventName} (version ${change.version}), fingerprint re-recorded`,
      );
    }
    return true;
  }
  out.err(
    "  ✗ event payload schemas changed without a raised event version; no migration file written.",
  );
  for (const line of describeUnversionedEventSchemaChanges(changes)) out.err(line);
  return false;
}

export async function runGenerateCommand(ctx: SchemaCliContext): Promise<number> {
  const { out, migrationsDir } = ctx;
  const parsed = parseGenerateName(ctx);
  if (parsed.kind === "exit") return parsed.code;
  const schemaMod = await loadSchemaModOrReport(ctx);
  if (schemaMod === undefined) return 1;
  const snapshotPath = join(migrationsDir, SNAPSHOT_FILENAME);
  const prevSnapshot = loadPreviousSnapshot(snapshotPath);
  const features = featureDefinitionsOf(schemaMod.features);
  const fingerprinted = features === undefined ? undefined : eventSchemaFingerprintsOf(features);
  if (fingerprinted !== undefined) reportUnfingerprintableEvents(out, fingerprinted);
  const result = generateMigration({
    ...(fingerprinted !== undefined && {
      eventSchemas: fingerprinted.fingerprints,
      compatibleEventSchemas: fingerprinted.compatible,
    }),
    metas: schemaMod.entityMetas,
    rowLevelSecurity: schemaMod.rowLevelSecurity,
    prevSnapshot,
    name: parsed.name,
    sequenceNumber: nextSequenceNumber(migrationsDir),
    priorMigrationsSql: readMigrationSqlTexts(migrationsDir),
  });

  if (result.unversionedEntityRenames.length > 0) {
    reportUnversionedEntityRenames(out, result.unversionedEntityRenames);
    return 1;
  }

  if (fingerprinted !== undefined) {
    const vouched = findVouchedEventSchemaChanges(
      prevSnapshot?.eventSchemas,
      fingerprinted.fingerprints,
      fingerprinted.compatible,
    );
    for (const change of vouched) {
      out.log(
        `  accepted event schema declared compatible by its definition: ${change.eventName} (version ${change.version})`,
      );
    }
  }

  if (!acceptOrRefuseEventSchemaChanges(out, result, parsed.acceptEventSchemas)) return 1;

  if (result.removedSoftDeletes.length > 0)
    reportRemovedSoftDeletes(out, result.removedSoftDeletes);

  if (hasNoSchemaChanges(result)) {
    reportNoSchemaChanges({ out, snapshotPath, prevSnapshot, result });
    return 0;
  }

  writeMigrationFiles(migrationsDir, snapshotPath, result);

  // Rebuild markers are written only for incremental migrations — the initial
  // migration (prevSnapshot===null) only creates tables, so there are no historical
  // events to replay.
  const rebuildTables = prevSnapshot === null ? [] : rebuildTablesFromDiff(result.diff);
  writeRebuildMarker(migrationsDir, result.filename, rebuildTables);

  reportGeneratedMigration(out, result, rebuildTables);
  return 0;
}
