import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ChangelogEntry } from "./engine/feature-changelog.ts";
import type { UpgradeCliOut } from "./upgrade-cli-internals.ts";
import {
  dedupeManualById,
  MAX_RESOLVE_REASON_LENGTH,
  type MarkerCarry,
  manualEntryId,
  type UpgradeMarkerResolvedManual,
} from "./upgrade-marker-parse.ts";

const GIT_GREP_NO_MATCH = 1;

// One list drives both scan paths: the git pathspecs and the file-walk fallback.
const SCAN_EXCLUDED_ROOT_DIRS = [".kumiko"];
const SCAN_EXCLUDED_DIRS = ["node_modules"];
const SCAN_EXCLUDED_FILES = ["CHANGELOG.md", "changes.json"];

const GIT_EXCLUDE_PATHSPECS = [
  ...SCAN_EXCLUDED_ROOT_DIRS.map((dir) => `:(exclude)${dir}`),
  // A wildcard pathspec loses git's leading-directory match, so the nested form needs the trailing /**.
  ...SCAN_EXCLUDED_DIRS.flatMap((dir) => [`:(exclude)${dir}`, `:(exclude)**/${dir}/**`]),
  ...SCAN_EXCLUDED_FILES.flatMap((file) => [`:(exclude)${file}`, `:(exclude)**/${file}`]),
];

// The file walk also skips .git; git grep never looks there.
function isExcludedFromScan(relativePath: string): boolean {
  const segments = relativePath.split(/[\\/]/);
  const fileName = segments[segments.length - 1] ?? "";
  const dirs = segments.slice(0, -1);
  return (
    SCAN_EXCLUDED_FILES.includes(fileName) ||
    dirs.includes(".git") ||
    dirs.some((dir) => SCAN_EXCLUDED_DIRS.includes(dir)) ||
    SCAN_EXCLUDED_ROOT_DIRS.includes(dirs[0] ?? "")
  );
}

// Exit 0 = hit, 1 = clean, anything else (no repo, git missing) = no verdict.
function gitGrepVerdict(targetDir: string, affects: readonly string[]): boolean | undefined {
  try {
    const grep = Bun.spawnSync(
      [
        "git",
        "grep",
        "-q",
        "-F",
        "--untracked",
        ...affects.flatMap((needle) => ["-e", needle]),
        "--",
        ".",
        ...GIT_EXCLUDE_PATHSPECS,
      ],
      { cwd: targetDir },
    );
    if (grep.exitCode === GIT_GREP_NO_MATCH) return true;
    return grep.exitCode === 0 ? false : undefined;
  } catch {
    return undefined;
  }
}

// Same question without git (the Studio builder has no repo and no git binary). Any read error
// counts as "mentioned": the scan is only a proof when it completed.
function fileWalkMentionsNone(targetDir: string, affects: readonly string[]): boolean {
  try {
    const files = new Bun.Glob("**/*").scanSync({ cwd: targetDir, dot: true, onlyFiles: true });
    for (const relativePath of files) {
      if (isExcludedFromScan(relativePath)) continue;
      const text = readFileSync(join(targetDir, relativePath), "utf-8");
      if (affects.some((needle) => text.includes(needle))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Only a complete scan counts as proof, via git grep or the file walk. A hit or an incomplete
// scan proves nothing: a wrong not-applicable hides a migration the app still needs, a missed
// one only costs a manual look.
function appMentionsNone(targetDir: string, affects: readonly string[]): boolean {
  return gitGrepVerdict(targetDir, affects) ?? fileWalkMentionsNone(targetDir, affects);
}

function notApplicableReason(affects: readonly string[]): string {
  const quoted = affects.map((needle) => `"${needle}"`).join(", ");
  return `no file in the app mentions ${quoted} (kumiko-upgrade affects scan)`.slice(
    0,
    MAX_RESOLVE_REASON_LENGTH,
  );
}

export function resolveUnaffectedEntries(
  targetDir: string,
  entries: readonly ChangelogEntry[],
  resolvedAt: string,
): UpgradeMarkerResolvedManual[] {
  const resolved: UpgradeMarkerResolvedManual[] = [];
  for (const entry of entries) {
    const { affects } = entry;
    if (affects === undefined || affects.length === 0) continue;
    if (!appMentionsNone(targetDir, affects)) continue;
    resolved.push({
      id: manualEntryId(entry.version, entry.title),
      version: entry.version,
      title: entry.title,
      resolution: "not-applicable",
      reason: notApplicableReason(affects),
      resolvedAt,
    });
  }
  return resolved;
}

// Moves the entries the app provably never touches from open to resolved before the marker is written.
// Entries still open from an earlier run are scanned again: that scan may have proven nothing
// back then (no git repo) or the changelog may have gained or narrowed `affects` since.
export function autoResolveUnaffected(
  out: UpgradeCliOut,
  targetDir: string,
  manualEntries: readonly ChangelogEntry[],
  allEntries: readonly ChangelogEntry[],
  previous: MarkerCarry,
  resolvedAt: string,
): MarkerCarry {
  const newIds = new Set(manualEntries.map((entry) => manualEntryId(entry.version, entry.title)));
  const openIds = new Set(previous.pendingManual.map((entry) => entry.id));
  const reopened = allEntries.filter((entry) => {
    const id = manualEntryId(entry.version, entry.title);
    return openIds.has(id) && !newIds.has(id);
  });
  const autoResolved = resolveUnaffectedEntries(
    targetDir,
    [...manualEntries, ...reopened],
    resolvedAt,
  );
  for (const entry of autoResolved) {
    out.log(`  ✓ ${entry.version} · ${entry.title}: not applicable, ${entry.reason}`);
  }
  if (autoResolved.length === 0) return previous;
  return {
    ...previous,
    resolvedManual: dedupeManualById([...previous.resolvedManual, ...autoResolved]),
  };
}
