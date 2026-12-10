// Standalone event-log ops CLI (`kumiko events prune`) for the production bundle, same shape as
// consumer-cli.ts: one runEventsCli(argv, out, options) entry point with its own DB connection.
// Exists because old events of a retired aggregate type can fail the rebuild that `schema apply`
// runs, and no other surface removes a type from the log.

import type { ConsumerCliOut } from "./consumer-cli-internals.ts";
import { createDbConnection, dbConnectionOptionsFromEnv } from "./db/connection.ts";
import { DEFAULT_ROW_LEVEL_SECURITY_MODE, type RowLevelSecurityMode } from "./db/render-rls-ddl.ts";
import { createRegistry } from "./engine/registry.ts";
import type { FeatureDefinition } from "./engine/types/feature.ts";
import {
  type AggregateTypeRemovalResult,
  removeAggregateTypes,
} from "./pipeline/aggregate-type-removal.ts";
import { ensureTemporalPolyfill } from "./time/index.ts";

export type RunEventsCliOptions = {
  /** The composed app features: needed to validate types and to find the projections they feed. */
  readonly features: readonly FeatureDefinition[];
  /** The mode the app runs with (`AppConfig.rowLevelSecurity`); the removal runs in system scope. */
  readonly rowLevelSecurity?: RowLevelSecurityMode;
};

export type ParsedEventsPruneArgs =
  | { readonly ok: true; readonly types: readonly string[]; readonly apply: boolean }
  | { readonly ok: false; readonly error: string };

const AGGREGATE_TYPE_FLAG = "--aggregate-type";
// Same spelling as `kumiko events prune` in the dev CLI: a comma-separated list.
const AGGREGATE_TYPES_FLAG = "--aggregate-types";

// Accepts "--aggregate-type <t>" (repeatable) and "--aggregate-types a,b", each also as "=value".
// The default is the dry run; only --apply deletes, and --dry-run restates the default. An unknown
// flag is an error rather than ignored: a typo must not turn into "delete nothing" or, worse, into
// a partial selection.
type PruneArgState = { types: string[]; apply: boolean; dryRun: boolean };

function splitFlagTypes(flag: string, value: string): string[] {
  return flag === AGGREGATE_TYPES_FLAG ? value.split(",") : [value];
}

// Returns how many extra argv slots the argument consumed, or the error to report.
function readPruneArg(
  argv: readonly string[],
  index: number,
  arg: string,
  state: PruneArgState,
): { readonly consumed: number } | { readonly error: string } {
  if (arg === "--apply") {
    state.apply = true;
    return { consumed: 0 };
  }
  if (arg === "--dry-run") {
    state.dryRun = true;
    return { consumed: 0 };
  }
  for (const flag of [AGGREGATE_TYPES_FLAG, AGGREGATE_TYPE_FLAG]) {
    if (arg === flag) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        return { error: `${flag} needs a value.` };
      }
      state.types.push(...splitFlagTypes(flag, value));
      return { consumed: 1 };
    }
    if (arg.startsWith(`${flag}=`)) {
      state.types.push(...splitFlagTypes(flag, arg.slice(flag.length + 1)));
      return { consumed: 0 };
    }
  }
  return { error: `Unknown argument: ${arg}` };
}

export function parseEventsPruneArgs(argv: readonly string[]): ParsedEventsPruneArgs {
  const state: PruneArgState = { types: [], apply: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    const read = readPruneArg(argv, i, arg, state);
    if ("error" in read) return { ok: false, error: read.error };
    i += read.consumed;
  }
  const { types, apply, dryRun } = state;
  if (apply && dryRun) {
    return { ok: false, error: "--apply and --dry-run exclude each other." };
  }
  if (types.length === 0) {
    return { ok: false, error: `At least one ${AGGREGATE_TYPE_FLAG} is required.` };
  }
  if (types.some((type) => type.trim().length === 0)) {
    return { ok: false, error: `${AGGREGATE_TYPE_FLAG} must not be empty.` };
  }
  return { ok: true, types: [...new Set(types)], apply };
}

function printHelp(write: (line: string) => void): void {
  write("");
  write("  Subcommands:");
  write("    prune --aggregate-types <a,b> | --aggregate-type <type> ... [--apply]");
  write("      Removes every event, snapshot, archive marker and dead letter of the given");
  write("      aggregate types, and empties the projections fed only by them.");
  write("      Without --apply it only reports counts.");
  write("");
}

function report(out: ConsumerCliOut, result: AggregateTypeRemovalResult): void {
  const { plan, deleted } = result;
  out.log("");
  for (const s of plan.stats) {
    out.log(
      `  ${s.aggregateType}: ${s.events} events, ${s.aggregates} aggregates, ${s.tenants} tenants`,
    );
  }
  for (const wiped of plan.wipedProjections) {
    const rows = deleted?.projectionRows[wiped.projection];
    out.log(
      `  projection ${wiped.projection} (${wiped.table.tableName}): ${rows === undefined ? "all rows would be deleted" : `${rows} rows deleted`}`,
    );
  }
  if (deleted === undefined) {
    out.log("");
    out.log("  Dry run, nothing deleted. Re-run with --apply to remove the above.");
  } else {
    out.log("");
    out.log(
      `  Deleted ${deleted.events} events, ${deleted.snapshots} snapshots, ${deleted.archivedStreams} archive markers, ` +
        `${deleted.upcasterDeadLetters + deleted.rebuildDeadLetters} dead letters.`,
    );
  }
  out.log("");
}

export async function runEventsCli(
  argv: readonly string[],
  out: ConsumerCliOut,
  options: RunEventsCliOptions,
): Promise<number> {
  // The standalone bundle never runs the app boot that installs Temporal; event rows carry
  // Temporal.Instant values.
  await ensureTemporalPolyfill();
  const [sub, ...rest] = argv;
  if (sub !== "prune") {
    if (sub !== undefined) out.err(`  Unknown subcommand: ${sub}`);
    printHelp(sub === undefined ? out.log : out.err);
    return sub === undefined ? 0 : 1;
  }
  const parsed = parseEventsPruneArgs(rest);
  if (!parsed.ok) {
    out.err(`  ${parsed.error}`);
    return 1;
  }
  const dbUrl = process.env["DATABASE_URL"];
  if (!dbUrl) {
    out.err("  DATABASE_URL not set.");
    return 1;
  }
  const { db, close } = createDbConnection({
    url: dbUrl,
    rowLevelSecurity: options.rowLevelSecurity ?? DEFAULT_ROW_LEVEL_SECURITY_MODE,
    ...dbConnectionOptionsFromEnv(),
  });
  try {
    const result = await removeAggregateTypes(db, createRegistry(options.features), {
      types: parsed.types,
      apply: parsed.apply,
    });
    report(out, result);
    return 0;
  } catch (e) {
    out.err("");
    // Message only: a driver error's stack can carry connection details.
    out.err(`  ${e instanceof Error ? e.message : String(e)}`);
    out.err("");
    return 1;
  } finally {
    await close();
  }
}
