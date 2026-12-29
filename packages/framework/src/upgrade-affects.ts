import { readdirSync, readFileSync } from "node:fs";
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
const GIT_GREP_MAX_BUFFER = 256 * 1024 * 1024;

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

// Needles are matched on the lines `git grep` prints, not on its -o output: -o reports only
// non-overlapping matches, so a needle overlapped by another one would be missed. -a keeps binary
// hits printing their line instead of "Binary file matches".
function gitMentionedNeedles(
  targetDir: string,
  needles: readonly string[],
): ReadonlySet<string> | undefined {
  try {
    const grep = Bun.spawnSync(
      [
        "git",
        "grep",
        "-a",
        "-h",
        "--no-color",
        "-F",
        "--untracked",
        ...needles.flatMap((needle) => ["-e", needle]),
        "--",
        ".",
        ...GIT_EXCLUDE_PATHSPECS,
      ],
      { cwd: targetDir, maxBuffer: GIT_GREP_MAX_BUFFER },
    );
    if (grep.exitCode === GIT_GREP_NO_MATCH) return new Set();
    if (grep.exitCode !== 0) return undefined;
    const printed = grep.stdout.toString("utf-8");
    return new Set(needles.filter((needle) => printed.includes(needle)));
  } catch {
    return undefined;
  }
}

function isSkippedDirectory(name: string, isRoot: boolean): boolean {
  return (
    name === ".git" ||
    SCAN_EXCLUDED_DIRS.includes(name) ||
    (isRoot && SCAN_EXCLUDED_ROOT_DIRS.includes(name))
  );
}

// Same question without git (the Studio builder has no repo and no git binary). The walk prunes
// excluded directories on the way down instead of listing them first (node_modules is huge),
// and every error makes the scan incomplete.
function walkMentionedNeedles(
  targetDir: string,
  needles: readonly string[],
): ReadonlySet<string> | undefined {
  const remaining = new Set(needles);
  const found = new Set<string>();
  const visit = (dir: string, isRoot: boolean): void => {
    for (const dirent of readdirSync(dir, { withFileTypes: true })) {
      if (remaining.size === 0) return;
      if (dirent.isSymbolicLink()) continue;
      const fullPath = join(dir, dirent.name);
      if (dirent.isDirectory()) {
        if (!isSkippedDirectory(dirent.name, isRoot)) visit(fullPath, false);
        continue;
      }
      if (!dirent.isFile() || SCAN_EXCLUDED_FILES.includes(dirent.name)) continue;
      const text = readFileSync(fullPath, "utf-8");
      for (const needle of remaining) {
        if (!text.includes(needle)) continue;
        remaining.delete(needle);
        found.add(needle);
      }
    }
  };
  try {
    visit(targetDir, true);
    return found;
  } catch {
    return undefined;
  }
}

// One scan per run for every needle of every entry. undefined means the scan was incomplete,
// which proves nothing: a wrong not-applicable hides a migration the app still needs, a missed
// one only costs a manual look. A needle git does not report is not proof either: git skips
// ignored folders of an outer repo, nested repos and unreadable files without failing, so the
// walk double-checks exactly those needles (it also sees ignored build output, which only errs
// on the safe side).
function mentionedNeedles(
  targetDir: string,
  needles: readonly string[],
): ReadonlySet<string> | undefined {
  const fromGit = gitMentionedNeedles(targetDir, needles);
  if (fromGit === undefined) return walkMentionedNeedles(targetDir, needles);
  const unconfirmed = needles.filter((needle) => !fromGit.has(needle));
  if (unconfirmed.length === 0) return fromGit;
  const fromWalk = walkMentionedNeedles(targetDir, unconfirmed);
  return fromWalk === undefined ? undefined : new Set([...fromGit, ...fromWalk]);
}

// An entry with a detector for any of its `affects` needles is not text-matched at all: the detector
// decides, so the entry uses the same rule as the guard that enforces it. It returns a message when the app is affected
// (the entry stays open and the message is logged), undefined when it is not.
export type AffectsDetector = (targetDir: string) => string | undefined;
export type AffectsDetectors = ReadonlyMap<string, AffectsDetector>;

function notApplicableReason(affects: readonly string[], detectors: AffectsDetectors): string {
  const decided = affects.filter((needle) => detectors.has(needle));
  const parts =
    decided.length > 0
      ? decided.map((needle) => `the "${needle}" check found nothing`)
      : [`no file in the app mentions ${affects.map((needle) => `"${needle}"`).join(", ")}`];
  return `${parts.join(", ")} (kumiko-upgrade affects scan)`.slice(0, MAX_RESOLVE_REASON_LENGTH);
}

// Published entries keep their fields, so a phrase that went out as a needle and that no file
// contains is corrected here; changeset parsing rejects new ones.
const PUBLISHED_NEEDLE_CORRECTIONS: ReadonlyMap<string, string> = new Map([
  ["managed workflows", "kumiko-managed"],
]);

// A phrase describes who is affected ("apps mounting x together with y"). Not finding its words in
// a file proves nothing, so the entry stays open.
function isPhrase(needle: string): boolean {
  return /\s/.test(needle);
}

function affectsNeedles(entry: ChangelogEntry): readonly string[] {
  return (entry.affects ?? []).map((needle) => PUBLISHED_NEEDLE_CORRECTIONS.get(needle) ?? needle);
}

// A detector that throws proves nothing, so the entry stays open and the error is shown.
function detectedBy(detector: AffectsDetector | undefined, targetDir: string): string[] {
  if (detector === undefined) return [];
  try {
    const message = detector(targetDir);
    return message === undefined ? [] : [message];
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [`the check failed, so it could not be ruled out: ${reason}`];
  }
}

export function resolveUnaffectedEntries(
  targetDir: string,
  entries: readonly ChangelogEntry[],
  resolvedAt: string,
  detectors: AffectsDetectors = new Map(),
  out?: UpgradeCliOut,
): UpgradeMarkerResolvedManual[] {
  const resolved: UpgradeMarkerResolvedManual[] = [];
  const scannable = entries.filter(
    (entry) => entry.affects !== undefined && entry.affects.length > 0,
  );
  if (scannable.length === 0) return resolved;
  const hasDetector = (entry: ChangelogEntry): boolean =>
    affectsNeedles(entry).some((needle) => detectors.has(needle));
  const textNeedles = [
    ...new Set(scannable.filter((entry) => !hasDetector(entry)).flatMap(affectsNeedles)),
  ];
  const mentioned =
    textNeedles.length === 0 ? new Set<string>() : mentionedNeedles(targetDir, textNeedles);
  if (mentioned === undefined) return resolved;
  for (const entry of scannable) {
    const affects = affectsNeedles(entry);
    if (!hasDetector(entry) && affects.some((n) => isPhrase(n) || mentioned.has(n))) continue;
    const detected = affects.flatMap((needle) => detectedBy(detectors.get(needle), targetDir));
    if (detected.length > 0) {
      for (const message of detected) {
        out?.log(`  ! ${entry.version} · ${entry.title}: applies, ${message}`);
      }
      continue;
    }
    resolved.push({
      id: manualEntryId(entry.version, entry.title),
      version: entry.version,
      title: entry.title,
      resolution: "not-applicable",
      reason: notApplicableReason(affects, detectors),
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
  detectors: AffectsDetectors = new Map(),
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
    detectors,
    out,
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
