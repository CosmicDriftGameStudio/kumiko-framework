#!/usr/bin/env bun
/**
 * Guard: SQL migrations do not write `read_*` projection tables or other `kumiko_*` tables.
 *
 * A projection is rebuilt from events, so DML (INSERT / UPDATE / DELETE / TRUNCATE) in a migration
 * is either redundant or silently diverges from the rebuild. Writes to the event-store tables are
 * the RLS-Session-Settings Guard's `[migration-store-write]` rule and are not counted here.
 *
 * Migrations that already ran are pinned by checksum and cannot be edited, so existing hits are
 * counted per file in `.kumiko-migration-dml-baseline.json` and may not grow. A new migration
 * either avoids the DML or carries `-- kumiko-lint-ignore migration-dml <reason>` on the
 * statement's first line or the line above (one statement per marker); marked statements do not
 * count. A missing baseline file counts as empty, so every hit fails until it is frozen with
 * `--write-baseline`.
 *
 * Usage:
 *   bun guards/guard-migration-dml.ts
 * Consumer (via the published `kumiko-guards` CLI):
 *   kumiko-guards guards --guard="Migration-DML Guard"
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { baselineRatchet } from "./_lib/baseline-ratchet";
import {
  ALL_REPO_KINDS,
  type AstGuard,
  buildSharedProject,
  filesForGuard,
  runStandalone,
  type ScanSpec,
} from "./_lib/guard-kit";
import { resolveRepoRoots } from "./_lib/roots";
import {
  MIGRATION_PATH_RE,
  numberedStatements,
  STORE_WRITE_RES,
  sqlFilesOf,
} from "./guard-rls-session-settings";

// The SQL files are read from the repo roots; the scan only keeps this guard in the shared project.
const SCAN: ScanSpec = {
  kinds: ALL_REPO_KINDS,
  scope: "source+tests",
  extensions: ["ts", "tsx"],
  frameworkWithin: ["packages/*/src/**", "samples/**"],
};

const NAME = String.raw`(?:"?\w+"?\.)?"?(\w+)"?`;
const PROJECTION_TABLE = String.raw`(?:"?\w+"?\.)?"?(?:read_|kumiko_)\w+"?(?![\w$])`;
const PROJECTION_WRITE_RES = [
  new RegExp(String.raw`\bINSERT\s+INTO\s+(?:ONLY\s+)?${PROJECTION_TABLE}`, "i"),
  new RegExp(String.raw`\bMERGE\s+INTO\s+(?:ONLY\s+)?${PROJECTION_TABLE}`, "i"),
  new RegExp(String.raw`\bUPDATE\s+(?:ONLY\s+)?${PROJECTION_TABLE}`, "i"),
  new RegExp(String.raw`\bDELETE\s+FROM\s+(?:ONLY\s+)?${PROJECTION_TABLE}`, "i"),
  new RegExp(
    String.raw`\bTRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?(?:${NAME}\s*,\s*)*${PROJECTION_TABLE}`,
    "i",
  ),
  new RegExp(String.raw`\bCOPY\s+${PROJECTION_TABLE}[^;]*?\bFROM\b`, "i"),
];
const MARKER_RE = /(?:^|\s)--\s*kumiko-lint-ignore\s+migration-dml\s+\S/;

function markerLinesOf(sql: string): number[] {
  return sql.split("\n").flatMap((text, i) => (MARKER_RE.test(text) ? [i + 1] : []));
}

export function findMigrationDml(sql: string, rel: string): Array<{ line: number }> {
  if (!MIGRATION_PATH_RE.test(rel)) return [];
  const unusedMarkers = new Set(markerLinesOf(sql));
  const found: Array<{ line: number }> = [];
  for (const { text, line } of numberedStatements(sql)) {
    if (STORE_WRITE_RES.some((re) => re.test(text))) continue;
    if (!PROJECTION_WRITE_RES.some((re) => re.test(text))) continue;
    const marker = [line, line - 1].find((candidate) => unusedMarkers.has(candidate));
    if (marker !== undefined) {
      unusedMarkers.delete(marker);
      continue;
    }
    found.push({ line });
  }
  return found;
}

const BASELINE_FILE_NAME = ".kumiko-migration-dml-baseline.json";
const BASELINE_COMMAND = `kumiko-guards guards --write-baseline --guard="Migration-DML Guard"`;

type Hits = { counts: Record<string, number>; firstLine: Record<string, number> };

function collectHits(rootDirs: readonly string[]): Hits {
  const hits: Hits = { counts: {}, firstLine: {} };
  for (const rootDir of rootDirs) {
    for (const file of sqlFilesOf(rootDir)) {
      const found = findMigrationDml(readFileSync(`${rootDir}/${file}`, "utf8"), file);
      const first = found[0];
      if (first === undefined) continue;
      hits.counts[file] = found.length;
      hits.firstLine[file] = first.line;
    }
  }
  return hits;
}

const BASELINE_UNIT = "migration DML statement(s)";
const REMEDIATION =
  "Let the projection rebuild from events instead; for a deliberate backfill add `-- kumiko-lint-ignore migration-dml <reason>` above the statement. Do not edit a migration that already ran (checksum).";

function ratchetFor(baselineFile: string) {
  return baselineRatchet({
    file: baselineFile,
    formatVersion: 1,
    unit: BASELINE_UNIT,
  });
}

function violationsOf(baselineFile: string, rootDirs: readonly string[], silent = false) {
  const { counts, firstLine } = collectHits(rootDirs);
  return ratchetFor(baselineFile).check(counts, REMEDIATION, {
    formatDriftRemediation: `Run \`${BASELINE_COMMAND}\` once.`,
    resolveLine: (file) => firstLine[file] ?? 1,
    silent,
  });
}

export function createGuard(args: { readonly baselineFile: string }): AstGuard {
  const baseline = ratchetFor(args.baselineFile);
  return {
    name: "Migration-DML Guard",
    scan: SCAN,
    hint: `after freezing existing migrations once: \`${BASELINE_COMMAND}\`; a new migration needs \`-- kumiko-lint-ignore migration-dml <reason>\` on a deliberate backfill`,
    run: (_files, roots = resolveRepoRoots()) => {
      return {
        violations: violationsOf(
          args.baselineFile,
          roots.map((root) => root.absPath),
        ),
      };
    },
    writeBaseline: (_files, roots = resolveRepoRoots()) => {
      baseline.write(collectHits(roots.map((root) => root.absPath)).counts);
    },
  };
}

// The upgrade entry for this guard asks the same question with the guard itself (baseline
// included), so an app the guard would fail never gets the entry resolved as "not applicable".
// That includes a baseline with headroom: the guard fails it until the baseline is tightened.
export function migrationDmlAffectsMessage(rootDir: string): string | undefined {
  const baselineFile = path.join(rootDir, BASELINE_FILE_NAME);
  const violations = violationsOf(baselineFile, [rootDir], true);
  if (violations.length === 0) return undefined;
  const brokenBaseline = violations.find((violation) => violation.file === baselineFile);
  if (brokenBaseline !== undefined)
    return `${BASELINE_FILE_NAME} is unusable: ${brokenBaseline.message}`;
  const isHeadroom = (violation: { readonly kind?: string }): boolean =>
    violation.kind === "headroom";
  const shownFiles = (list: readonly { readonly file: string }[]): string => {
    const files = [...new Set(list.map((violation) => violation.file))];
    const more = files.length > 3 ? ` and ${files.length - 3} more` : "";
    return `${files.slice(0, 3).join(", ")}${more}`;
  };
  const unfrozen = violations.filter((violation) => !isHeadroom(violation));
  if (unfrozen.length === 0) {
    return `${BASELINE_FILE_NAME} has headroom for ${shownFiles(violations)}, so the guard fails; tighten it with \`bunx ${BASELINE_COMMAND}\` and commit it`;
  }
  return `migration DML on read_*/kumiko_* tables is not frozen in ${shownFiles(unfrozen)}; freeze existing ones once with \`bunx ${BASELINE_COMMAND}\` and commit ${BASELINE_FILE_NAME}`;
}

export const guard = createGuard({
  baselineFile: path.join(process.cwd(), BASELINE_FILE_NAME),
});

if (import.meta.main) {
  if (process.argv.slice(2).includes("--write-baseline")) {
    const project = buildSharedProject([guard]);
    guard.writeBaseline?.(filesForGuard(project, guard));
    process.exit(0);
  }
  runStandalone(guard);
}
