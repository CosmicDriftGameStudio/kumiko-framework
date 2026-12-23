import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { getFlag, getStringFlag, type ParsedArgs, parseArgs } from "./arg-parser.ts";
import { type ChangelogEntry, parseFeatureChangelog } from "./engine/index.ts";

import { ensureTemporalPolyfill } from "./time/index.ts";
import type { AffectsDetectors } from "./upgrade-affects.ts";
import { applyPlannedUpgrade, type CodemodLocation } from "./upgrade-apply.ts";
import {
  CODEMOD_SUBDIR,
  findCodemodScriptsRoot,
  findFeatureChangelogFiles,
  type UpgradeCliOut,
} from "./upgrade-cli-internals.ts";
import { parseStoredMarker } from "./upgrade-marker-parse.ts";
import {
  type MarkerRead,
  type Planned,
  pendingEntries,
  planError,
  resolveUpgradeBaseline,
  SEMVER_CORE_RE,
  type UpgradeFiles,
  type UpgradeMarker,
  type UpgradePlan,
} from "./upgrade-plan.ts";
import { failUpgrade, reportUpgradeJson, reportUpgradeText } from "./upgrade-report.ts";
import { resolveManualMigrations } from "./upgrade-resolve.ts";

function readPackageJson(packageJsonPath: string): object | null {
  if (!existsSync(packageJsonPath)) return null;
  try {
    const pkg: unknown = JSON.parse(readFileSync(packageJsonPath, "utf-8"));
    return typeof pkg === "object" && pkg !== null ? pkg : null;
  } catch {
    return null;
  }
}

function readPackageJsonVersion(packageJsonPath: string): string | null {
  const pkg = readPackageJson(packageJsonPath);
  return pkg !== null && "version" in pkg && typeof pkg.version === "string" ? pkg.version : null;
}

// bun.lock pins transitive packages too, so a repo that only depends on
// kumiko-cli/-guards still records the bundled-features version it resolved.
// Prerelease pins keep their suffix like a node_modules package.json does: the
// marker must record the canary, not claim the release it previews.
function readLockfileVersion(dir: string, pkgName: string): string | null {
  const lockPath = join(dir, "bun.lock");
  if (!existsSync(lockPath)) return null;
  const pinned = new RegExp(`"@cosmicdrift/${pkgName}": \\["@cosmicdrift/${pkgName}@([^"]+)"`).exec(
    readFileSync(lockPath, "utf-8"),
  )?.[1];
  return pinned !== undefined && SEMVER_CORE_RE.test(pinned) ? pinned : null;
}

function isRepoBoundary(dir: string): boolean {
  if (existsSync(join(dir, ".git"))) return true;
  const pkg = readPackageJson(join(dir, "package.json"));
  return pkg !== null && "workspaces" in pkg;
}

function readPackageVersionAt(dir: string, pkgName: string, repoLocalPath: string): string | null {
  return (
    readPackageJsonVersion(join(dir, `node_modules/@cosmicdrift/${pkgName}/package.json`)) ??
    readPackageJsonVersion(join(dir, repoLocalPath)) ??
    readLockfileVersion(dir, pkgName)
  );
}

// Walks up from a workspace member to the repo's own root (.git or a
// package.json with workspaces) but never past it: walking on from a worktree
// nested in a parent workspace read that workspace's version, and the
// isolated linker keeps transitive packages out of node_modules.
function readPackageVersion(root: string, pkgName: string, repoLocalPath: string): string | null {
  let dir = root;
  for (;;) {
    const version = readPackageVersionAt(dir, pkgName, repoLocalPath);
    if (version !== null || isRepoBoundary(dir)) return version;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// Changelog entries come from @cosmicdrift/kumiko-bundled-features (see
// findFeaturesDirs); comparing against the framework version instead
// compares unrelated packages once the two stop being versioned in lockstep.
function readCurrentVersion(root: string): string | null {
  return (
    readPackageVersion(root, "kumiko-bundled-features", "packages/bundled-features/package.json") ??
    readPackageVersion(root, "kumiko-framework", "packages/framework/package.json")
  );
}

function readChangelogFile(filePath: string): ChangelogEntry[] {
  if (!existsSync(filePath)) return [];
  try {
    return [...(parseFeatureChangelog(readFileSync(filePath, "utf-8"), filePath)?.entries ?? [])];
  } catch {
    // Skip malformed files
    return [];
  }
}

// The start directory and its parents, at most 10 levels.
function ancestorDirs(start: string): string[] {
  const dirs = [start];
  let dir = start;
  while (dirs.length < 10) {
    const parent = join(dir, "..");
    if (parent === dir) break;
    dirs.push(parent);
    dir = parent;
  }
  return dirs;
}

function installedPackageNames(scopeDir: string): string[] {
  return (
    readdirSync(scopeDir, { withFileTypes: true })
      // Dirent has lstat semantics: workspace-linked packages are symlinks.
      .filter(
        (d) => (d.isDirectory() || d.isSymbolicLink()) && d.name !== "kumiko-bundled-features",
      )
      .map((d) => d.name)
  );
}

// bundled-features is excluded: findFeaturesDirs collects it per feature
// (src/<feature>/changes.json), every other package has one src/changes.json.
export function findPackageChangelogFiles(cwd: string): string[] {
  const isFrameworkRepo = existsSync(join(cwd, "packages/framework"));
  if (isFrameworkRepo) {
    const packagesDir = join(cwd, "packages");
    return readdirSync(packagesDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== "bundled-features")
      .map((d) => join(packagesDir, d.name, "src", "changes.json"))
      .filter((p) => existsSync(p));
  }

  // Consumer/app repo: walk up (same 10-level cap as the other node_modules
  // walks) collecting every hoisted @cosmicdrift package's changes.json.
  // Dedupe by package dir name — the nearest node_modules to cwd wins, same
  // precedence as findCodemodScriptsRoot/readPackageVersion. realpath also
  // dedupes a workspace symlink that resolves to an already-collected file.
  const changelogByName = new Map<string, string>();
  for (const dir of ancestorDirs(cwd)) {
    const scopeDir = join(dir, "node_modules/@cosmicdrift");
    if (!existsSync(scopeDir)) continue;
    for (const name of installedPackageNames(scopeDir)) {
      // Claimed by the nearest scope even without a changelog, so a farther
      // node_modules can't contribute another version of the same package.
      changelogByName.getOrInsertComputed(name, () => join(scopeDir, name, "src", "changes.json"));
    }
  }
  const changelogByRealPath = new Map<string, string>();
  for (const changelogPath of changelogByName.values()) {
    if (!existsSync(changelogPath)) continue;
    changelogByRealPath.getOrInsertComputed(realpathSync(changelogPath), () => changelogPath);
  }
  return [...changelogByRealPath.values()];
}

// Detected by presence of changes.json, not a package-name prefix — a
// prefix heuristic silently stops matching once packages are renamed or a
// differently-named package is added.
function hasPackageWithChangelog(packagesDir: string): boolean {
  return readdirSync(packagesDir, { withFileTypes: true }).some(
    (d) =>
      d.isDirectory() &&
      (existsSync(join(packagesDir, d.name, "changes.json")) ||
        existsSync(join(packagesDir, d.name, "src", "changes.json"))),
  );
}

export function findFeaturesDirs(cwd: string): string[] {
  const dirs: string[] = [];

  // Framework repo: packages/bundled-features/src
  const fwDir = join(cwd, "packages/bundled-features/src");
  if (existsSync(fwDir)) dirs.push(fwDir);

  // Enterprise repo: packages/<name>/src/changes.json or packages/<name>/changes.json.
  // Skipped inside the framework repo itself (packages/framework present): every
  // package's own changes.json is already collected via findPackageChangelogFiles,
  // and would otherwise get double-counted as one here.
  const isFrameworkRepo = existsSync(join(cwd, "packages/framework"));
  const entDir = join(cwd, "packages");
  if (!isFrameworkRepo && existsSync(entDir) && hasPackageWithChangelog(entDir)) dirs.push(entDir);

  // App repos: walk up to find bundled-features in hoisted node_modules.
  // Skipped inside the framework repo — the workspace symlink points back at
  // the dir already collected above and would duplicate every entry.
  if (dirs.includes(fwDir)) return dirs;

  const hoisted = ancestorDirs(cwd)
    .map((dir) => join(dir, "node_modules/@cosmicdrift/kumiko-bundled-features/src"))
    .find((candidate) => existsSync(candidate));
  return hoisted === undefined ? dirs : [...dirs, hoisted];
}

function isOutside(relativePath: string): boolean {
  return relativePath.startsWith("..") || isAbsolute(relativePath);
}

// Consumer-facing codemod scripts ship inside the published
// @cosmicdrift/kumiko-feature-ast package (src/scripts/codemod), not at the
// git repo root — only the installed package path exists in a consumer's
// node_modules after a plain npm/bun install.
// Resolves a changes.json `codemod` field to an absolute script path,
// refusing anything that would escape scripts/codemod/ (path traversal,
// absolute paths, symlinks pointing outward) or that isn't a real .ts file.
function resolveCodemodScriptAt(
  codemodScriptsRoot: string,
  codemodField: string | undefined,
): string | null {
  if (!codemodField) return null;
  if (codemodField.includes("\0") || codemodField.startsWith("/") || !codemodField.endsWith(".ts"))
    return null;

  const scriptsRoot = join(codemodScriptsRoot, CODEMOD_SUBDIR);
  const resolved = join(codemodScriptsRoot, codemodField);
  const rel = relative(scriptsRoot, resolved);
  if (rel === "" || isOutside(rel)) return null;
  if (!existsSync(resolved)) return null;

  try {
    const realResolved = realpathSync(resolved);
    const realScriptsRoot = realpathSync(scriptsRoot);
    if (isOutside(relative(realScriptsRoot, realResolved))) return null;
  } catch {
    return null;
  }

  return resolved;
}

// First arg is the consumer repo root (same as findCodemodScriptsRoot) —
// not the scripts root — so out-of-tree callers keep compiling against the
// public upgrade-cli subpath without silently resolving to null.
export function resolveCodemodScript(
  repoRoot: string,
  codemodField: string | undefined,
): string | null {
  const scriptsRoot = findCodemodScriptsRoot(repoRoot);
  if (!scriptsRoot) return null;
  return resolveCodemodScriptAt(scriptsRoot, codemodField);
}

function writeUpgradeMarker(targetDir: string, marker: UpgradeMarker): void {
  const dir = join(targetDir, ".kumiko");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "upgrade-state.json"), `${JSON.stringify(marker, null, 2)}\n`, "utf-8");
}

// A missing marker is a bootstrap app that never ran `--apply`; an
// existing but unreadable one must not silently fall back to the installed
// version, or a bare `--apply` would skip every codemod in between.
function readMarker(targetDir: string): MarkerRead {
  const markerPath = join(targetDir, ".kumiko", "upgrade-state.json");
  if (!existsSync(markerPath)) return { kind: "missing" };
  try {
    const marker = parseStoredMarker(JSON.parse(readFileSync(markerPath, "utf-8")));
    return marker === null ? { kind: "invalid" } : { kind: "ok", version: marker.version, marker };
  } catch {
    return { kind: "invalid" };
  }
}

function upgradeFilesOf(targetDir: string): UpgradeFiles {
  const changelogPath = join(targetDir, "CHANGELOG.md");
  return {
    readMarker: () => readMarker(targetDir),
    writeMarker: (marker) => writeUpgradeMarker(targetDir, marker),
    rewriteChangelog: (rewrite) => {
      const content = rewrite(
        existsSync(changelogPath) ? readFileSync(changelogPath, "utf-8") : undefined,
      );
      if (content !== undefined) writeFileSync(changelogPath, content, "utf-8");
    },
    findCodemodScripts: ({ repoRoot, resolveFrom }) => {
      const own = resolveFrom === undefined ? null : findCodemodScriptsRoot(resolveFrom);
      const scriptsRoot = own ?? findCodemodScriptsRoot(repoRoot);
      if (scriptsRoot === null) return null;
      return (codemodField) => resolveCodemodScriptAt(scriptsRoot, codemodField);
    },
  };
}

const UPGRADE_USAGE = `kumiko-upgrade [--from <version>] [--dir <path>] [--json] [--verbose] [--apply [--dry-run]]
kumiko-upgrade --resolve <id|version>[,<id|version>...] --reason "<text>" [--not-applicable] [--dir <path>]

  --from <version>   filter baseline version (default: last applied marker, or the installed version)
  --dir <path>       target directory to check/apply against (default: cwd)
  --json             machine-readable output
  --verbose          include full migration details for each pending entry
  --apply            run codemods for pending changes and write the upgrade marker
                     (one run moves the marker to the installed version; manual migrations stay listed as open)
  --resolve <refs>   mark open manual migrations as done; ref = full id or a version with exactly one open entry
  --reason <text>    required with --resolve, max 500 characters
  --not-applicable   with --resolve, record the entries as not applicable instead of migrated
  --dry-run          with --apply, report what would run without writing anything
  --help, -h         print this usage and exit`;

function collectAllChangelogEntries(cwd: string): Planned<readonly ChangelogEntry[]> {
  const featuresDirs = findFeaturesDirs(cwd);
  const packageChangelogFiles = findPackageChangelogFiles(cwd);
  if (featuresDirs.length === 0 && packageChangelogFiles.length === 0) {
    return planError(
      "Could not find bundled-features directory.",
      "Run from framework/enterprise repo or an app with node_modules.",
    );
  }
  const changelogFiles = [
    ...featuresDirs.flatMap((dir) => findFeatureChangelogFiles(dir)),
    ...packageChangelogFiles,
  ];
  return { kind: "ok", value: changelogFiles.flatMap(readChangelogFile) };
}

function planUpgrade(args: ParsedArgs, cwd: string, targetDir: string): Planned<UpgradePlan> {
  const dirFlag = getStringFlag(args, "dir");
  // The installed version is resolved even when --from is set, so --json can
  // report both the filter baseline and what's really there.
  const baseline = resolveUpgradeBaseline({
    installedVersion: readCurrentVersion(cwd),
    markerRead: readMarker(targetDir),
    fromFlag: getStringFlag(args, "from"),
  });
  if (baseline.kind === "error") return baseline;
  const entries = collectAllChangelogEntries(cwd);
  if (entries.kind === "error") return entries;
  const allEntries = entries.value;
  // Installed version of the target the marker belongs to (cwd unless --dir).
  const targetInstalledVersion = dirFlag
    ? readCurrentVersion(targetDir)
    : baseline.value.installedVersion;
  const target = { ...baseline.value, targetInstalledVersion };
  const pending = pendingEntries(allEntries, target);
  return { kind: "ok", value: { ...target, allEntries, pending } };
}

// Shared by `kumiko upgrade` and the published kumiko-upgrade bin.
export async function runUpgradeCli(
  argv: readonly string[],
  cwd: string,
  out: UpgradeCliOut,
  options?: {
    readonly repoRoot?: string;
    // The bin's own directory: codemods then come from the feature-ast its own install resolves, not
    // from whichever copy sits first above the app (a workspace parent may hoist another version).
    readonly codemodResolveFrom?: string;
    // Entries whose `affects` needle needs the rule of a guard (packages/guards), which the
    // framework cannot import; the bins pass them in.
    readonly affectsDetectors?: AffectsDetectors;
  },
): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    out.log(UPGRADE_USAGE);
    return 0;
  }
  // Standalone CLI entry, not booted via runProdApp/runDevApp — Temporal needs an explicit polyfill here.
  await ensureTemporalPolyfill();
  const args = parseArgs(argv);

  // Resolved once here (not just inside --apply) so both the filter
  // baseline and the --apply codemod run target the same directory.
  const dirFlag = getStringFlag(args, "dir");
  const targetDir = dirFlag ? resolve(dirFlag) : cwd;
  if (!existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
    return failUpgrade(out, `--dir path is not a directory: ${targetDir}`);
  }

  const files = upgradeFilesOf(targetDir);
  if (args.flags.has("resolve")) {
    return resolveManualMigrations(out, args, targetDir, files);
  }

  const planned = planUpgrade(args, cwd, targetDir);
  if (planned.kind === "error") return failUpgrade(out, ...planned.lines);
  if (getFlag(args, "apply")) {
    const location: CodemodLocation = {
      repoRoot: options?.repoRoot ?? cwd,
      resolveFrom: options?.codemodResolveFrom,
      affectsDetectors: options?.affectsDetectors,
    };
    return applyPlannedUpgrade(args, { out, targetDir, plan: planned.value, location, files });
  }
  if (getFlag(args, "json")) return reportUpgradeJson(out, planned.value);
  return reportUpgradeText(out, planned.value, getFlag(args, "verbose"));
}
