// Public exports of packages/framework and packages/bundled-features must not
// disappear (rename/removal) without a breaking changelog entry.
//
// Check mode compares the current export surface against the committed
// baseline UNCONDITIONALLY: any baseline name missing today is a finding, the
// changelog is never consulted, so one old breaking entry can never blanket-
// cover later unrelated removals. The changelog gates `--write-baseline`
// instead: refreezing so that a name drops requires either a `breaking`
// changes.json entry naming it at or above the OLD baseline's freeze version,
// or an open .changeset/*.md whose kumiko-changes block is `breaking` for the
// owning feature (the version PR only writes changes.json at release), or the
// write is refused.
// Without an old baseline, `--write-baseline` is a bootstrap freeze.
//
// The committed baseline is a file the PR itself can edit (or delete and
// bootstrap-freeze), so check mode with `--base=<ref>` additionally reads the
// baseline from the merge-base with <ref> and runs every drop against THAT
// baseline through the same ratchet gate as `--write-baseline`. Only when the
// base has no baseline either is there nothing to protect.
//
// Scope: only the two packages with a changes.json home. packages/framework
// has ONE changelog (src/changes.json); packages/bundled-features has one PER
// FEATURE (src/<feature>/changes.json, feature = first export-key segment).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { Project } from "ts-morph";
import { cliFlagsError, type GuardViolation, reportResults } from "./_lib/guard-kit";
import {
  BASELINE_FILE,
  BASELINE_FORMAT_VERSION,
  type BaselinePayload,
  type ExportsByKey,
  type PackageExportsMap,
  readBaseBaseline,
  readBaselineFile,
} from "./_lib/public-exports-baseline";
import {
  changesetFeatureFor,
  isCoveredByChangelog,
  isCoveredByPendingChangeset,
  loadPendingBreakingChanges,
  owningChangelogPath,
  type PackageName,
  type PendingBreakingChanges,
  pendingFeaturesFor,
  readChangelogEntries,
} from "./_lib/public-exports-coverage";
import { frameworkTsConfigPath, resolveRepoRoots } from "./_lib/roots";

export const PUBLIC_EXPORTS_CHANGELOG_FLAGS: readonly string[] = [
  "--write-baseline",
  "--no-baseline",
];

const PACKAGE_DIRS: Record<PackageName, string> = {
  framework: "packages/framework",
  "bundled-features": "packages/bundled-features",
};

function isPackageName(v: string): v is PackageName {
  return Object.hasOwn(PACKAGE_DIRS, v);
}

// No changes.json home yet; logged so the gap stays visible instead of a silent cap.
const OUT_OF_SCOPE_PACKAGES = [
  "types",
  "dev-server",
  "headless",
  "renderer-web",
  "renderer",
] as const;

const BASE_FLAG_PREFIX = "--base=";
const REFREEZE_COMMAND = "bun packages/guards/src/cli.ts public-exports-changelog --write-baseline";

export type MissingExport = {
  readonly pkg: string;
  readonly key: string;
  readonly names: readonly string[];
};

export type UncoveredFinding = {
  readonly pkg: string;
  readonly key: string;
  readonly names: readonly string[];
  readonly changelogPath: string;
  readonly snippet: string;
  readonly cliHint: string;
};

export type PackageScan = {
  readonly pkg: PackageName;
  readonly version: string;
  readonly exportsMap: ExportsByKey;
};

// ── Export names per entry file ──────────────────────────────────────

// Barrel files re-export via `export * from "./x"`: real module resolution
// (no skipFileDependencyResolution) is required to see through those,
// otherwise getExportedDeclarations() only sees the barrel's own top-level
// names. addSourceFileAtPath is idempotent, so a shared entry is parsed once.
export function exportNamesForEntry(project: Project, absEntryPath: string): string[] {
  const sourceFile = project.addSourceFileAtPath(absEntryPath);
  return [...sourceFile.getExportedDeclarations().keys()].sort(compareByCodepoint);
}

// ── Diff logic (pure) ────────────────────────────────────────────────────

export function diffExports(
  baseline: PackageExportsMap,
  current: PackageExportsMap,
): MissingExport[] {
  return Object.entries(baseline).flatMap(([pkg, keys]) =>
    Object.entries(keys).flatMap(([key, baselineNames]) => {
      const currentNames = current[pkg]?.[key] ?? [];
      const names = baselineNames.filter((n) => !currentNames.includes(n));
      return names.length > 0 ? [{ pkg, key, names }] : [];
    }),
  );
}

// ── Package scan (fs + ts-morph) ─────────────────────────────────────────

function entryRelPathForExportValue(value: unknown): string | null {
  const entry = isPlainObject(value) ? value["default"] : value;
  return typeof entry === "string" && entry.endsWith(".ts") ? entry : null;
}

function scanPackage(cwd: string, project: Project, pkg: PackageName): PackageScan | null {
  const pkgDir = resolve(cwd, PACKAGE_DIRS[pkg]);
  const pkgJsonPath = join(pkgDir, "package.json");
  if (!existsSync(pkgJsonPath)) {
    console.log(`  ${pkg}: package.json not found (${pkgJsonPath}), skipped.`);
    return null;
  }
  let pkgJson: unknown;
  try {
    pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf-8"));
  } catch (e) {
    console.error(
      `  ${pkg}: package.json unreadable (${e instanceof Error ? e.message : String(e)}). Fix the file so it is valid JSON.`,
    );
    return null;
  }
  const manifest = isPlainObject(pkgJson) ? pkgJson : {};
  const version = typeof manifest["version"] === "string" ? manifest["version"] : "0.0.0";
  const exportsField = manifest["exports"];
  const exportsObj = isPlainObject(exportsField) ? exportsField : {};

  const exportsMap = Object.fromEntries(
    Object.entries(exportsObj).flatMap(([key, value]) => {
      const entryRel = entryRelPathForExportValue(value);
      if (!entryRel) return [];
      return [[key, exportNamesForEntry(project, resolve(pkgDir, entryRel))] as const];
    }),
  );
  return { pkg, version, exportsMap };
}

function scanAllPackages(cwd: string, project: Project): PackageScan[] {
  return Object.keys(PACKAGE_DIRS)
    .filter(isPackageName)
    .flatMap((pkg) => scanPackage(cwd, project, pkg) ?? []);
}

function toPackageExportsMap(scans: readonly PackageScan[]): PackageExportsMap {
  return Object.fromEntries(scans.map((scan) => [scan.pkg, scan.exportsMap]));
}

function logOutOfScopeNotice(): void {
  console.log(`  Out of scope (no changes.json home yet): ${OUT_OF_SCOPE_PACKAGES.join(", ")}`);
}

// ── Guard main logic (testable, separate from the CLI) ──────────────────

export type EvaluateMode = "check" | "no-baseline";

export type EvaluateResult = {
  readonly scans: readonly PackageScan[];
  readonly baselineStatus: "ok" | "missing" | "format-drift" | "skipped";
  readonly findings: readonly UncoveredFinding[];
};

function buildFinding(missing: MissingExport, scans: readonly PackageScan[]): UncoveredFinding {
  const { pkg, key, names } = missing;
  if (!isPackageName(pkg)) {
    throw new Error(
      `baseline package key not in scope: ${pkg}. Remove the key from the baseline or re-freeze it with --write-baseline.`,
    );
  }
  const version = scans.find((s) => s.pkg === pkg)?.version ?? "0.0.0";
  const title = `${names.join(", ")} removed/renamed from ${pkg}${key}`;
  const snippet = JSON.stringify(
    { version, type: "breaking", title, detail: "TODO", migration: "TODO" },
    null,
    2,
  );
  const cliHint = `add a breaking kumiko-changes block (feature: ${changesetFeatureFor(pkg, key)}) that names ${names.join(", ")} to a .changeset/*.md, then run ${REFREEZE_COMMAND}`;
  const changelogPath = owningChangelogPath(pkg, key);
  return { pkg, key, names, changelogPath, snippet, cliHint };
}

function frameworkBaselinePath(cwd: string): string | undefined {
  const frameworkRoot = resolveRepoRoots(cwd).find((r) => r.kind === "framework");
  return frameworkRoot ? join(frameworkRoot.absPath, BASELINE_FILE) : undefined;
}

function vacuousFinding(): UncoveredFinding {
  return {
    pkg: "(none)",
    key: "",
    names: [],
    changelogPath: "",
    snippet: "",
    cliHint:
      "Run from the kumiko-framework checkout (packages/framework, packages/bundled-features)",
  };
}

// A package absent from this checkout must read as "not applicable", not as "every export of it
// vanished", so only the sections of packages scanned this run are compared.
function droppedFromScanned(
  baseline: BaselinePayload,
  scans: readonly PackageScan[],
): MissingExport[] {
  const scanned = new Set<string>(scans.map((s) => s.pkg));
  const sections = Object.entries(baseline.packages).filter(([pkg]) => scanned.has(pkg));
  return diffExports(Object.fromEntries(sections), toPackageExportsMap(scans));
}

function findingsAgainstBaseline(
  baseline: BaselinePayload,
  scans: readonly PackageScan[],
): UncoveredFinding[] {
  for (const pkg of Object.keys(baseline.packages).filter((key) => !isPackageName(key))) {
    console.error(
      `  Baseline contains unknown package key "${pkg}", ignored (only framework|bundled-features). Remove the key from the baseline or re-freeze it with --write-baseline.`,
    );
  }
  return droppedFromScanned(baseline, scans).map((m) => buildFinding(m, scans));
}

export function evaluatePublicExportsChangelog(args: {
  readonly cwd: string;
  readonly project: Project;
  readonly mode: EvaluateMode;
  /** Tests pass an explicit path; production resolves `<framework root>/.kumiko-public-exports-baseline.json`. */
  readonly baselinePath?: string;
  /** Baseline as committed on the PR's merge-base; its drops go through the ratchet gate. */
  readonly baseBaseline?: BaselinePayload;
  readonly pendingBreakingChanges?: PendingBreakingChanges;
}): EvaluateResult {
  logOutOfScopeNotice();
  const scans = scanAllPackages(args.cwd, args.project);
  if (scans.length === 0 && args.mode === "check") {
    console.error(
      "  No package scanned: the guard would pass vacuously. Run it from a kumiko-framework checkout that contains the framework package.",
    );
    return { scans, baselineStatus: "ok", findings: [vacuousFinding()] };
  }

  if (args.mode === "no-baseline") {
    console.log("  Baseline comparison skipped (--no-baseline).");
    return { scans, baselineStatus: "skipped", findings: [] };
  }

  const baselinePath = args.baselinePath ?? frameworkBaselinePath(args.cwd);
  if (baselinePath === undefined || !existsSync(baselinePath)) {
    console.error(
      `  No baseline found (${baselinePath ?? BASELINE_FILE}). Freeze one with \`--write-baseline\` and commit it.`,
    );
    return { scans, baselineStatus: "missing", findings: [] };
  }

  const parsed = readBaselineFile(baselinePath);
  if (parsed.kind !== "ok") {
    console.error(
      `  Baseline ${parsed.kind === "unreadable" ? "unreadable" : "format drift"} (${baselinePath}). Re-run with \`--write-baseline\`.`,
    );
    return { scans, baselineStatus: "format-drift", findings: [] };
  }

  const findings = findingsAgainstBaseline(parsed.baseline, scans);
  if (args.baseBaseline) {
    const alreadyReported = new Set(findings.map(findingIdentity));
    const ratchet = uncoveredDrops(
      args.cwd,
      scans,
      args.baseBaseline,
      args.pendingBreakingChanges ?? new Map(),
    );
    findings.push(...ratchet.filter((f) => !alreadyReported.has(findingIdentity(f))));
  }
  return { scans, baselineStatus: "ok", findings };
}

function findingIdentity(f: UncoveredFinding): string {
  return `${f.pkg}|${f.key}|${f.names.join(",")}`;
}

// ── Write baseline ────────────────────────────────────────────────────────

// An absent, unreadable or format-drifted old baseline means "nothing frozen
// yet to protect" (bootstrap): the freeze itself repairs that state.
function readOldBaselineForRefreeze(baselinePath: string): BaselinePayload | null {
  if (!existsSync(baselinePath)) return null;
  const parsed = readBaselineFile(baselinePath);
  return parsed.kind === "ok" ? parsed.baseline : null;
}

// Ratchet gate for --write-baseline: dropping a name that was in the OLD
// baseline requires a qualifying breaking changelog entry, or the new baseline
// is refused entirely.
function uncoveredDrops(
  cwd: string,
  scans: readonly PackageScan[],
  oldBaseline: BaselinePayload,
  pendingBreakingChanges: PendingBreakingChanges,
): UncoveredFinding[] {
  return droppedFromScanned(oldBaseline, scans)
    .filter((m) => {
      if (!isPackageName(m.pkg)) return false;
      const coveredByChangeset = pendingFeaturesFor(cwd, m.pkg, m.key, pendingBreakingChanges).some(
        (feature) => isCoveredByPendingChangeset(pendingBreakingChanges, feature, m.names),
      );
      if (coveredByChangeset) return false;
      const entries = readChangelogEntries(join(cwd, owningChangelogPath(m.pkg, m.key)));
      return !isCoveredByChangelog(entries, oldBaseline.asOfVersion, m.names);
    })
    .map((m) => buildFinding(m, scans));
}

export function writeBaseline(
  cwd: string,
  project: Project,
  baselinePath: string,
  pendingBreakingChanges: PendingBreakingChanges = new Map(),
): number {
  logOutOfScopeNotice();
  const scans = scanAllPackages(cwd, project);
  const frameworkScan = scans.find((s) => s.pkg === "framework");
  if (!frameworkScan) {
    console.error(
      "  framework package.json missing: asOfVersion undetermined, baseline not written. Run it from a kumiko-framework checkout.",
    );
    return 1;
  }

  const oldBaseline = readOldBaselineForRefreeze(baselinePath);
  if (oldBaseline) {
    const uncovered = uncoveredDrops(cwd, scans, oldBaseline, pendingBreakingChanges);
    if (uncovered.length > 0) {
      report({ scans, baselineStatus: "ok", findings: uncovered });
      console.error(
        "\n  Baseline not written: the findings above need a breaking changelog entry or an open breaking changeset first.",
      );
      return 1;
    }
  }

  // A package absent from THIS run's scans keeps its old baseline section
  // verbatim, otherwise a partial-checkout refreeze would silently drop its
  // entire coverage.
  const scannedPkgNames = new Set<string>(scans.map((s) => s.pkg));
  const keptSections = Object.entries(oldBaseline?.packages ?? {}).filter(
    ([pkg]) => isPackageName(pkg) && !scannedPkgNames.has(pkg),
  );
  const packages = { ...toPackageExportsMap(scans), ...Object.fromEntries(keptSections) };
  const payload: BaselinePayload = {
    format: BASELINE_FORMAT_VERSION,
    generated: Temporal.Now.instant().toString().slice(0, 10),
    // framework and bundled-features are lockstep-versioned: one asOfVersion covers both.
    asOfVersion: frameworkScan.version,
    packages,
  };
  writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`);
  const total = Object.values(payload.packages).reduce(
    (sum, keys) => sum + Object.keys(keys).length,
    0,
  );
  console.log(
    `  Baseline written: ${baselinePath} (${total} subpaths, asOfVersion=${payload.asOfVersion})`,
  );
  return 0;
}

// ── Report + CLI ──────────────────────────────────────────────────────────

function findingsToViolations(findings: readonly UncoveredFinding[]): GuardViolation[] {
  return findings.map((f) => ({
    file: f.changelogPath || "(no-package-scanned)",
    line: 1,
    message:
      f.names.length > 0
        ? `${f.pkg}${f.key}: ${f.names.join(", ")} — ${f.cliHint}`
        : f.cliHint || "no package scanned",
  }));
}

function report(result: EvaluateResult): void {
  for (const scan of result.scans) {
    console.log(
      `  ${scan.pkg}: ${Object.keys(scan.exportsMap).length} subpaths scanned (version ${scan.version}).`,
    );
  }
  const violations = findingsToViolations(result.findings);
  if (violations.length === 0) {
    console.log("  No uncovered missing exports.");
    return;
  }
  reportResults([
    {
      name: "public-exports-changelog",
      ok: false,
      ms: 0,
      outcome: { violations },
      hint: `Add a breaking kumiko-changes block that names the dropped export to a .changeset/*.md, then run ${REFREEZE_COMMAND}.`,
    },
  ]);
}

// undefined = the open changesets could not be read; the diagnosis is printed already.
async function pendingChangesOrReport(
  frameworkRootAbsPath: string,
): Promise<PendingBreakingChanges | undefined> {
  try {
    return await loadPendingBreakingChanges(frameworkRootAbsPath);
  } catch (e) {
    console.error(
      `  Cannot read open changesets: ${e instanceof Error ? e.message : String(e)}. Fix the changeset file named above.`,
    );
    return undefined;
  }
}

// undefined = the ratchet inputs could not be read; the diagnosis is printed already.
async function baseRatchetFor(
  scanCwd: string,
  mode: EvaluateMode,
  baseRef: string | undefined,
): Promise<
  { baseBaseline?: BaselinePayload; pendingBreakingChanges?: PendingBreakingChanges } | undefined
> {
  if (baseRef === undefined || mode !== "check") return {};
  const base = readBaseBaseline(scanCwd, baseRef);
  if (base.kind === "error") {
    console.error(`  ${base.detail}`);
    return undefined;
  }
  if (base.kind === "absent") return {};
  const pendingBreakingChanges = await pendingChangesOrReport(scanCwd);
  return pendingBreakingChanges && { baseBaseline: base.baseline, pendingBreakingChanges };
}

export async function runPublicExportsChangelogCli(
  argv: readonly string[],
  cwd: string = process.cwd(),
): Promise<number> {
  const baseArg = argv.find((arg) => arg.startsWith(BASE_FLAG_PREFIX));
  const flagsError = cliFlagsError(
    "public-exports-changelog",
    argv.filter((arg) => !arg.startsWith(BASE_FLAG_PREFIX)),
    PUBLIC_EXPORTS_CHANGELOG_FLAGS,
  );
  if (flagsError !== undefined) {
    console.error(flagsError);
    return 1;
  }

  const frameworkRoot = resolveRepoRoots(cwd).find((r) => r.kind === "framework");
  if (!frameworkRoot) {
    console.log("  public-exports-changelog: no kumiko-framework root found, nothing to scan.");
    return 0;
  }
  const tsConfigFilePath = frameworkTsConfigPath(cwd);
  if (tsConfigFilePath === undefined) {
    console.error(
      "  public-exports-changelog: framework tsconfig.json not found. Run it from a complete kumiko-framework checkout.",
    );
    return 1;
  }
  const project = new Project({ tsConfigFilePath, skipAddingFilesFromTsConfig: true });
  const scanCwd = frameworkRoot.absPath;

  if (argv.includes("--write-baseline")) {
    const pending = await pendingChangesOrReport(scanCwd);
    if (pending === undefined) return 1;
    return writeBaseline(scanCwd, project, join(scanCwd, BASELINE_FILE), pending);
  }

  const mode: EvaluateMode = argv.includes("--no-baseline") ? "no-baseline" : "check";
  const ratchet = await baseRatchetFor(scanCwd, mode, baseArg?.slice(BASE_FLAG_PREFIX.length));
  if (ratchet === undefined) return 1;
  const result = evaluatePublicExportsChangelog({ cwd: scanCwd, project, mode, ...ratchet });
  report(result);
  const baselineBroken =
    result.baselineStatus === "format-drift" || result.baselineStatus === "missing";
  return baselineBroken || result.findings.length > 0 ? 1 : 0;
}
