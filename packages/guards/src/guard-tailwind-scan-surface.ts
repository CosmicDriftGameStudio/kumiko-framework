#!/usr/bin/env bun
/**
 * Guard: `className` string-literal tokens under kumiko-framework's
 * `packages/bundled-features/src/**` must already be reachable through the
 * real Tailwind `@source` scan surface (`packages/renderer/src` +
 * `samples/**\/src`, see `packages/renderer/src/web/styles.css`).
 * bundled-features itself is NOT part of that scan surface: expanding
 * `@source` there was verified to work in the monorepo build but makes the
 * standalone npm-consumer case (no monorepo-relative scan path) falsely
 * green. A class used only in bundled-features silently drops out of the
 * compiled CSS at runtime, with no build/lint error.
 *
 * V1 scope, deliberately not a Tailwind-CLI CSS regen: only plain
 * string-literal `className="..."` JSX attributes are extracted on the
 * bundled-features side — no `cn(...)`, no template literals, no dynamic
 * class maps. The allow-set (the real scan surface) is read generously
 * instead — every string/template-literal in those files, not just
 * `className` attributes — because Tailwind's own scanner is a text scan,
 * not JSX-attribute-aware; under-approximating the allow side would turn
 * into false positives on a guard that blocks CI. Tokens compare WITH their
 * modifier prefixes intact (`hover:mb-2` is its own Tailwind candidate,
 * distinct from `mb-2`).
 *
 * Baseline-regression guard: pins the
 * currently-known violation count per file. Reductions are allowed but
 * don't auto-update the baseline. A missing baseline file counts as an empty baseline, so every existing hit fails until it is frozen with `--write-baseline`.
 *
 * Usage:
 *   bun guards/guard-tailwind-scan-surface.ts                  # compare against baseline
 *   bun guards/guard-tailwind-scan-surface.ts --write-baseline # (re)write the baseline
 *   bun guards/guard-tailwind-scan-surface.ts --no-baseline    # skip the comparison
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import * as path from "node:path";
import { Glob } from "bun";
import { type SourceFile, SyntaxKind } from "ts-morph";
import { baselineRatchet } from "./_lib/baseline-ratchet";
import {
  type AstGuard,
  buildSharedProject,
  filesForGuard,
  type GuardOutcome,
  type GuardViolation,
  relFromRepoRoot,
  runStandalone,
  type ScanSpec,
} from "./_lib/guard-kit";
import { hasIgnoreTag } from "./_lib/ignore-tag";
import { findLocalRepo, isFlatSrcLayout, type RepoRoot, resolveRepoRoots } from "./_lib/roots";

const ROOT = process.cwd();
// Baselines are committed at the repo root, not wherever the guard happens
// to run from — resolve against the local repo, falling back to cwd only
// when no repo root could be resolved at all (e.g. a bare in-memory test).
const BASELINE_ROOT = findLocalRepo()?.absPath ?? ROOT;

const TARGET_DIR = "packages/bundled-features/src/";
const SCAN: ScanSpec = {
  scope: "source",
  extensions: ["ts", "tsx"],
  kinds: ["framework"],
  frameworkWithin: [
    "packages/bundled-features/src/**/*.tsx",
    "packages/renderer/src/**",
    "samples/**/src/**",
  ],
};
const EXCLUDE = /(__tests__|\.test\.tsx?$|\.integration\.tsx?$|\.d\.tsx?$)/;
const IGNORE_TAG = "kumiko-lint-ignore tailwind-scan-surface";

function classTokens(text: string): string[] {
  return text.split(/\s+/).filter((token) => token.length > 0);
}

// The allow-set mirrors what Tailwind's own scanner sees over the real
// @source surface: every string/template-literal text in the file, not
// just JSX className attributes — cn(...) calls, variant maps and shared
// class constants in renderer/samples legitimately emit
// classes too. No EXCLUDE filter here on purpose: the @source globs
// themselves scan __tests__/*.test.tsx just the same, so excluding them
// from the allow-set would manufacture false positives.
function allStringLikeTokens(sf: SourceFile): Set<string> {
  const literalTexts = (
    [SyntaxKind.StringLiteral, SyntaxKind.NoSubstitutionTemplateLiteral] as const
  ).flatMap((kind) => sf.getDescendantsOfKind(kind).map((s) => s.getLiteralText()));
  const templatePartTexts = [
    SyntaxKind.TemplateHead,
    SyntaxKind.TemplateMiddle,
    SyntaxKind.TemplateTail,
  ].flatMap((kind) =>
    sf.getDescendantsOfKind(kind).map((s) => s.getText().replace(/^[`}]|[`$]{?$/g, "")),
  );
  return new Set([...literalTexts, ...templatePartTexts].flatMap(classTokens));
}

export interface Finding {
  readonly file: string;
  readonly line: number;
  readonly token: string;
}

function isTargetFile(sf: SourceFile, roots: readonly RepoRoot[]): boolean {
  return relFromRepoRoot(sf.getFilePath(), roots).startsWith(TARGET_DIR);
}

function unreachableClasses(sf: SourceFile, allowed: ReadonlySet<string>): Finding[] {
  const file = path.relative(ROOT, sf.getFilePath());
  return sf.getDescendantsOfKind(SyntaxKind.JsxAttribute).flatMap((attr) => {
    if (attr.getNameNode().getText() !== "className") return [];
    const literal = attr.getInitializer()?.asKind(SyntaxKind.StringLiteral);
    if (literal === undefined) return [];
    const offending = classTokens(literal.getLiteralText()).filter((token) => !allowed.has(token));
    if (offending.length === 0 || hasIgnoreTag(attr, IGNORE_TAG)) return [];
    const line = literal.getStartLineNumber();
    return offending.map((token) => ({ file, line, token }));
  });
}

function scan(files: readonly SourceFile[], roots: readonly RepoRoot[]): Finding[] {
  const allowed = new Set(
    files.filter((sf) => !isTargetFile(sf, roots)).flatMap((sf) => [...allStringLikeTokens(sf)]),
  );
  const findings = files
    .filter((sf) => isTargetFile(sf, roots) && !EXCLUDE.test(sf.getFilePath()))
    .flatMap((sf) => unreachableClasses(sf, allowed));
  for (const { file, line, token } of findings) {
    console.warn(
      `  [tailwind-scan-surface WARN] ${file}:${line}  class "${token}" is outside the Tailwind scan surface (renderer/src, samples/**/src)`,
    );
  }
  return findings;
}

function countByFile(findings: readonly { readonly file: string }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const f of findings) counts[f.file] = (counts[f.file] ?? 0) + 1;
  return counts;
}

const BASELINE_FILE = ".kumiko-tailwind-scan-surface-baseline.json";
const tailwindScanSurfaceBaseline = (baselineRoot: string) =>
  baselineRatchet({
    file: path.join(baselineRoot, BASELINE_FILE),
    formatVersion: 1,
    unit: "class token(s)",
  });

// Second, independent rule: a consuming app repo (studio,
// publicstatus, …) imports Framework AND Enterprise packages by npm name
// (@cosmicdrift/* resp. @cosmicdriftgamestudio/*). Every one of them that
// ships .tsx with `className` under its own scan surface (renderer/src +
// samples/**/src) needs its own `@source` entry in the app's
// styles.css — nothing else scans it. Missed cases so far: kumiko-designer
// in studio, kumiko-ai-agent in publicstatus — both fixed by hand, both
// silent (no build/lint error) until noticed visually. This does not need
// ts-morph: it reads package.json + styles.css + a plain text scan of the
// dependency's shipped .tsx files directly off disk, independent of the
// scan-selected SourceFile list above.
const APP_STYLES_REL = "src/styles.css";
const PACKAGE_SCOPE = /^@cosmicdrift(?:gamestudio)?\//;
const CLASSNAME_ATTR = /\bclassName\s*=/;
// Hoisting depths a workspace/npm install can put node_modules at, relative
// to the app root: flat (own node_modules), one level up (bun workspace
// hoist to the parent), two levels up (worktree parked under .wt/<app>/).
const NODE_MODULES_HOPS = ["", "..", "../.."];

export interface SourceCoverageFinding {
  readonly file: string;
  readonly line: number;
  readonly packageName: string;
  readonly example: string;
}

function readJsonSafe(absPath: string): Record<string, unknown> | undefined {
  if (!existsSync(absPath)) return undefined;
  try {
    return JSON.parse(readFileSync(absPath, "utf-8"));
  } catch {
    return undefined;
  }
}

function dependencyNames(pkg: Record<string, unknown>): string[] {
  const names = ["dependencies", "devDependencies"].flatMap((field) => {
    const deps = pkg[field];
    return typeof deps === "object" && deps !== null ? Object.keys(deps) : [];
  });
  return [...new Set(names)].filter((name) => PACKAGE_SCOPE.test(name));
}

function resolvePackageDir(appRoot: string, pkgName: string): string | undefined {
  return NODE_MODULES_HOPS.map((hop) => path.join(appRoot, hop, "node_modules", pkgName)).find(
    (candidate) => existsSync(candidate),
  );
}

// Proof the package actually needs a scan entry: at least one shipped .tsx
// under src/ with a `className=` attribute. A type-only or headless package
// (no JSX styling) legitimately needs no @source entry.
function classNameExampleIn(pkgDir: string): string | undefined {
  const srcDir = path.join(pkgDir, "src");
  if (!existsSync(srcDir)) return undefined;
  for (const rel of new Glob("**/*.tsx").scanSync({ cwd: srcDir })) {
    if (/(?:__tests__)|(?:\.test\.tsx$)/.test(rel)) continue;
    const abs = path.join(srcDir, rel);
    let content: string;
    try {
      content = readFileSync(abs, "utf-8");
    } catch {
      continue;
    }
    if (CLASSNAME_ATTR.test(content)) return path.join("src", rel);
  }
  return undefined;
}

// Resolves `@import "spec";` specifiers in a CSS file to the imported file's
// absolute path — a bare/package specifier (`@cosmicdrift/kumiko-renderer/
// web/styles.css`) resolves through the SAME node_modules hop search as a
// package dependency (it IS one); a relative specifier (`./x.css`) resolves
// against the importing file's own directory. Unresolvable imports (e.g.
// Tailwind's own `"tailwindcss"`) are dropped, not thrown on.
// A subpath like "@scope/name/web/styles.css" only exists as a file through
// the package's `exports` map ("./web/styles.css" -> "./src/web/styles.css").
function resolveThroughPackageExports(appRoot: string, spec: string): string | undefined {
  const [scope, name, ...rest] = spec.split("/");
  if (scope === undefined || name === undefined || rest.length === 0) return undefined;
  const pkgDir = resolvePackageDir(appRoot, `${scope}/${name}`);
  if (pkgDir === undefined) return undefined;
  const exportsField = readJsonSafe(path.join(pkgDir, "package.json"))?.["exports"];
  if (typeof exportsField !== "object" || exportsField === null) return undefined;
  const target = Object.entries(exportsField).find(([key]) => key === `./${rest.join("/")}`)?.[1];
  if (typeof target !== "string") return undefined;
  const abs = path.join(pkgDir, target);
  return existsSync(abs) ? abs : undefined;
}

function cssDirectives(css: string, directive: "import" | "source") {
  const pattern = new RegExp(`@${directive}\\s+["']([^"']+)["']`, "g");
  return [...css.matchAll(pattern)].flatMap(({ 1: raw, index }) =>
    raw === undefined || index === undefined ? [] : [{ raw, index }],
  );
}

function resolveCssImport(spec: string, cssDir: string, appRoot: string): string | undefined {
  // Package-style specifier including its subpath (e.g. "@scope/name/
  // styles.css") — resolvePackageDir's node_modules hop search works
  // unchanged since it only checks existence, file or directory alike.
  if (!spec.startsWith(".")) {
    return resolvePackageDir(appRoot, spec) ?? resolveThroughPackageExports(appRoot, spec);
  }
  const candidate = path.resolve(cssDir, spec);
  return existsSync(candidate) ? candidate : undefined;
}

function resolveCssImports(cssAbsPath: string, css: string, appRoot: string): string[] {
  return cssDirectives(css, "import").flatMap(
    ({ raw }) => resolveCssImport(raw, path.dirname(cssAbsPath), appRoot) ?? [],
  );
}

// The static (non-glob) directory an `@source` entry names, resolved
// relative to the CSS FILE THAT DECLARES IT (Tailwind's own resolution
// rule) — not the app's styles.css. A path that doesn't exist in this
// install layout (e.g. the monorepo-only entry inside a standalone npm
// consumer) is dropped: it names nothing here, so it covers nothing here.
function sourceStaticDirsFromCss(cssAbsPath: string): string[] {
  if (!existsSync(cssAbsPath)) return [];
  const dir = path.dirname(cssAbsPath);
  return cssDirectives(readFileSync(cssAbsPath, "utf-8"), "source")
    .map(({ raw }) => path.resolve(dir, raw.replace(/\*.*$/s, "").replace(/\/$/, "") || "."))
    .filter((abs) => existsSync(abs));
}

function realpathOrSelf(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

// The deprecated renderer-web stylesheet only `@import`s the renderer's, so the
// chain has to be followed past the first hop.
function resolveCssImportsTransitively(cssAbsPath: string, css: string, appRoot: string): string[] {
  const seen = new Set<string>();
  const queue = resolveCssImports(cssAbsPath, css, appRoot);
  for (let imported = queue.shift(); imported !== undefined; imported = queue.shift()) {
    if (seen.has(imported)) continue;
    seen.add(imported);
    if (!existsSync(imported) || statSync(imported).isDirectory()) continue;
    queue.push(...resolveCssImports(imported, readFileSync(imported, "utf-8"), appRoot));
  }
  return [...seen];
}

function isSameBranch(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}${path.sep}`) || b.startsWith(`${a}${path.sep}`);
}

// A package is covered if an `@source` entry — in the app's own styles.css
// OR in a CSS file it `@import`s (e.g. the renderer's web stylesheet, which ships its own
// @source lines for the framework's scan surface) — resolves, in THIS
// install layout, to a directory on the same branch as the package's own
// directory (either one nested inside the other: the entry could scan the
// package's full dir or just its `src/` subtree, and a package could in
// principle sit inside a broader scanned tree). Compared via realpath
// because node_modules resolution (symlinked workspace package) and an
// @source path resolved from inside another package's own source tree
// (monorepo-relative) can reach the same directory through different routes.
function isCoveredByImportChain(
  stylesAbs: string,
  css: string,
  appRoot: string,
  pkgDir: string,
): boolean {
  const realPkgDir = realpathOrSelf(pkgDir);
  return resolveCssImportsTransitively(stylesAbs, css, appRoot).some((imported) =>
    sourceStaticDirsFromCss(imported).some((staticDir) =>
      isSameBranch(realPkgDir, realpathOrSelf(staticDir)),
    ),
  );
}

function isRendererWebStylesheetImport(css: string): boolean {
  return (
    css.includes("kumiko-renderer/web/styles.css") || css.includes("kumiko-renderer-web/styles.css")
  );
}

function appStylesheets(roots: readonly RepoRoot[]) {
  return roots
    .filter((root) => isFlatSrcLayout(root))
    .flatMap((root) => {
      const stylesAbs = path.join(root.absPath, APP_STYLES_REL);
      if (!existsSync(stylesAbs)) return [];
      const css = readFileSync(stylesAbs, "utf-8");
      const file = path.relative(ROOT, stylesAbs);
      return [{ appRoot: root.absPath, stylesAbs, css, file }];
    });
}

export function scanSourceCoverage(roots: readonly RepoRoot[]): SourceCoverageFinding[] {
  return appStylesheets(roots).flatMap(({ appRoot, stylesAbs, css, file }) => {
    // Only apps on the renderer web @source convention are in scope — an
    // app without that @import never had a scan surface to extend.
    if (!isRendererWebStylesheetImport(css)) return [];
    const pkg = readJsonSafe(path.join(appRoot, "package.json"));
    if (!pkg) return [];
    return dependencyNames(pkg).flatMap((name) => {
      if (css.includes(name)) return []; // already @source'd (or @import'd, e.g. the renderer's web stylesheet itself)
      const dir = resolvePackageDir(appRoot, name);
      if (dir === undefined) return [];
      const example = classNameExampleIn(dir);
      if (example === undefined) return [];
      if (isCoveredByImportChain(stylesAbs, css, appRoot, dir)) return [];
      return [{ file, line: 1, packageName: name, example }];
    });
  });
}

// Third, independent rule: an `@source` glob that is already present and
// resolves on disk can still match nothing once the referenced package is
// installed from a registry instead of a workspace symlink — the symlink
// exposes the package's full source checkout (`src/`) included, a registry
// tarball only ships what its `package.json` `files` allowlists. This is
// exactly the bug that got past the guard the first time, so it's a hard
// violation, not a warning: no baseline/ratchet, every finding fails the run
// directly (still only under baseline comparison — `--no-baseline` reports it
// like the other rules but doesn't fail).
const NODE_MODULES_PKG_SEGMENT = /node_modules\/((?:@[^/]+\/)?[^/]+)\/([^/]+)/;

export interface PublishedScanSurfaceFinding {
  readonly file: string;
  readonly line: number;
  readonly glob: string;
  readonly packageName: string;
  readonly segment: string;
  readonly filesField: readonly string[];
}

interface NodeModulesSourceEntry {
  readonly raw: string;
  readonly line: number;
  readonly packageName: string;
  readonly segment: string;
  readonly packageDir: string;
}

// The segment is covered if `files` names it exactly or names a path that
// starts with it (`"src"` or `"src/web"` both cover the `src` segment) —
// mirrors how npm itself matches `files` entries against publish candidates.
function filesFieldCoversSegment(filesField: readonly string[], segment: string): boolean {
  return filesField.some((entry) => {
    const normalized = entry.replace(/^\.\//, "").replace(/(?<!\/)\/+$/, "");
    return normalized === segment || normalized.startsWith(`${segment}/`);
  });
}

// Resolved relative to the CSS file's own directory, same rule as
// sourceStaticDirsFromCss — only entries whose node_modules/<pkg> segment
// exists in THIS install layout are considered (a dead hop for a different
// layout names nothing here, same tolerance as the rest of the guard).
function nodeModulesSourceEntries(cssAbsPath: string, css: string): NodeModulesSourceEntry[] {
  const dir = path.dirname(cssAbsPath);
  return cssDirectives(css, "source").flatMap(({ raw, index }) => {
    const [, packageName, segment] = NODE_MODULES_PKG_SEGMENT.exec(raw) ?? [];
    if (packageName === undefined || segment === undefined) return [];
    const pathBeforeNodeModules = raw.slice(0, raw.indexOf("node_modules/"));
    const packageDir = path.resolve(dir, `${pathBeforeNodeModules}node_modules/${packageName}`);
    if (!existsSync(packageDir)) return [];
    const line = css.slice(0, index).split("\n").length;
    return [{ raw, line, packageName, segment, packageDir }];
  });
}

function groupByPackage(
  entries: readonly NodeModulesSourceEntry[],
): Map<string, NodeModulesSourceEntry[]> {
  const byPackage = new Map<string, NodeModulesSourceEntry[]>();
  for (const entry of entries) {
    const list = byPackage.get(entry.packageName) ?? [];
    list.push(entry);
    byPackage.set(entry.packageName, list);
  }
  return byPackage;
}

function unpublishedEntries(
  file: string,
  packageName: string,
  entries: readonly NodeModulesSourceEntry[],
): PublishedScanSurfaceFinding[] {
  const pkg = readJsonSafe(path.join(entries[0]?.packageDir ?? "", "package.json"));
  if (pkg === undefined) return [];
  const files = pkg["files"];
  if (!Array.isArray(files)) return [];
  const filesField = files.filter((f): f is string => typeof f === "string");
  // Legit second glob: another @source of the same package already
  // hits a published path (e.g. dist/**/*.js) — the dead one is only
  // a harmless workspace-flow convenience, not a coverage gap.
  if (entries.some((e) => filesFieldCoversSegment(filesField, e.segment))) return [];
  return entries.map(({ line, raw, segment }) => ({
    file,
    line,
    glob: raw,
    packageName,
    segment,
    filesField,
  }));
}

export function scanPublishedScanSurface(
  roots: readonly RepoRoot[],
): PublishedScanSurfaceFinding[] {
  return appStylesheets(roots).flatMap(({ stylesAbs, css, file }) =>
    [...groupByPackage(nodeModulesSourceEntries(stylesAbs, css))].flatMap(
      ([packageName, entries]) => unpublishedEntries(file, packageName, entries),
    ),
  );
}

function formatPublishedScanSurfaceMessage(f: PublishedScanSurfaceFinding): string {
  const filesText = f.filesField.join(", ");
  return `@source "${f.glob}" targets '${f.segment}/' but ${f.packageName} only publishes [${filesText}] — matches nothing in a registry install`;
}

// No baseline: every finding is a violation, unconditionally — see the
// comment above NODE_MODULES_PKG_SEGMENT for why this one doesn't ratchet.
function publishedScanSurfaceViolations(
  findings: readonly PublishedScanSurfaceFinding[],
): GuardViolation[] {
  return findings.map((f) => ({
    file: f.file,
    line: f.line,
    message: formatPublishedScanSurfaceMessage(f),
  }));
}

const SOURCE_COVERAGE_BASELINE_FILE = ".kumiko-tailwind-source-coverage-baseline.json";
const sourceCoverageBaseline = (baselineRoot: string) =>
  baselineRatchet({
    file: path.join(baselineRoot, SOURCE_COVERAGE_BASELINE_FILE),
    formatVersion: 1,
    unit: "missing @source entry/entries",
  });

// One place for "what goes into the baseline", used by both the compare and
// the write path.
export const baselineCounts: (findings: readonly Finding[]) => Record<string, number> = countByFile;
export const sourceCoverageBaselineCounts: (
  findings: readonly SourceCoverageFinding[],
) => Record<string, number> = countByFile;

function ratchetViolations(
  baseline: ReturnType<typeof baselineRatchet>,
  findings: readonly { readonly file: string; readonly line: number }[],
  message: string,
): GuardViolation[] {
  return baseline.check(countByFile(findings), message, {
    formatDriftRemediation:
      "Run `bun guards/guard-tailwind-scan-surface.ts --write-baseline` once.",
    resolveLine: (file) => findings.find((f) => f.file === file)?.line ?? 1,
  });
}

export function analyse(
  files: readonly SourceFile[],
  compareBaseline: boolean,
  roots: readonly RepoRoot[] = resolveRepoRoots(),
  baselineRoot: string = BASELINE_ROOT,
): GuardOutcome {
  const findings = scan(files, roots);
  const coverageFindings = scanSourceCoverage(roots);
  const publishedViolations = publishedScanSurfaceViolations(scanPublishedScanSurface(roots));
  for (const { file, line, message } of publishedViolations) {
    console.warn(`  [tailwind-scan-surface WARN] ${file}:${line}  ${message}`);
  }
  if (!compareBaseline) {
    console.log("  Baseline comparison skipped (--no-baseline).");
    return { violations: [] };
  }
  return {
    violations: [
      ...ratchetViolations(
        tailwindScanSurfaceBaseline(baselineRoot),
        findings,
        "Class outside the @source scan surface (renderer/src, samples/**/src) — reuse a class already emitted there, or move the styling into renderer/src/web.",
      ),
      ...ratchetViolations(
        sourceCoverageBaseline(baselineRoot),
        coverageFindings,
        "Package delivers Tailwind classes without @source coverage in this app — add an @source entry for both install layouts (pattern: existing bundled-features entries).",
      ),
      ...publishedViolations,
    ],
  };
}

export function createGuard(options: { readonly baselineRoot?: string } = {}): AstGuard {
  const baselineRoot = options.baselineRoot ?? BASELINE_ROOT;
  return {
    name: "Tailwind-Scan-Surface Guard",
    ignoreTag: IGNORE_TAG,
    scan: SCAN,
    hint:
      "Tailwind class in bundled-features outside the @source scan surface (renderer/src, samples/**/src) " +
      `— reuse a class already emitted there, or move the styling into renderer/src/web. Justified exception: // ${IGNORE_TAG} <reason>. ` +
      "Package without @source coverage in an app: add an @source entry for both install layouts. " +
      "@source with a node_modules/<pkg>/<segment> path: check whether <pkg> even publishes that segment (package.json files).",
    run: (files, roots = resolveRepoRoots()) => analyse(files, true, roots, baselineRoot),
  };
}

export const guard: AstGuard = createGuard();

// Flags are read ONLY here, not in run() — the shared runner
// (run-ui-guards.ts) runs every guard with the same argv, a
// --write-baseline there must not silently rewrite the baseline.
if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.includes("--write-baseline")) {
    const project = buildSharedProject([guard]);
    const findings = scan(filesForGuard(project, guard), resolveRepoRoots());
    tailwindScanSurfaceBaseline(BASELINE_ROOT).write(baselineCounts(findings));
    sourceCoverageBaseline(BASELINE_ROOT).write(
      sourceCoverageBaselineCounts(scanSourceCoverage(resolveRepoRoots())),
    );
    process.exit(0);
  }
  if (args.includes("--no-baseline")) {
    const project = buildSharedProject([guard]);
    analyse(filesForGuard(project, guard), false);
    process.exit(0);
  }
  runStandalone(guard);
}
