import { realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { Glob } from "bun";
import { type RepoKind, repoKindSchema } from "../repo-manifest/index.ts";
import type { RepoRoot } from "./roots";

// Security-shaped guards name this explicitly: the default skips "tooling" roots, and a one-word manifest kind must not switch them off.
export const ALL_REPO_KINDS: readonly RepoKind[] = repoKindSchema.options;

export type ScanScope = "source" | "tests";
export type ScanExtension = "ts" | "tsx";

type ScanSpecBase = {
  readonly extensions: readonly ScanExtension[];
  /** Manifest roles to scan; omitted = every root except "tooling" — a guard
   *  must opt in to scanning an infra/build-tooling root explicitly. */
  readonly kinds?: readonly RepoKind[];
  /** Repo-relative globs; in a kind "framework" root only files matching one of them are kept (replaces `within` there). */
  readonly frameworkWithin?: readonly string[];
  /** Repo-relative globs of files added on top of the scope's own hits (e.g. Playwright `e2e/` dirs outside sourceRoots/testGlobs); manifest excludes and the extension filter still apply. */
  readonly extraGlobs?: readonly string[];
};

export type ScanSpec =
  | (ScanSpecBase & {
      readonly scope: "source";
      /** Globs relative to the matched source root dir; narrows only. */
      readonly within?: readonly string[];
    })
  | (ScanSpecBase & { readonly scope: "tests" })
  // Union of the source and test surface — for guards that correlate source declarations with test coverage.
  | (ScanSpecBase & { readonly scope: "source+tests" });

export type RootScan = {
  readonly root: RepoRoot;
  /** Absolute paths handed to the guard, sorted. */
  readonly files: readonly string[];
  /** All .ts/.tsx under the declared sourceRoots minus excludes, before extension/within filters — the floor input. */
  readonly sourceSurface: number;
};

type Hit = {
  readonly repoRel: string;
  /** Set only for source hits — the path relative to the matched sourceRoot. */
  readonly sourceRootRel?: string;
};

// Many guards share the same source/test surface per root — scan each
// (root, pattern) pair from disk only once per process.
const globScanCache = new Map<string, readonly string[]>();

function scanGlob(rootAbsPath: string, pattern: string): readonly string[] {
  const key = JSON.stringify([rootAbsPath, pattern]);
  const cached = globScanCache.get(key);
  if (cached) return cached;
  const rootReal = realpathSync(rootAbsPath);
  const scanned = new Glob(pattern).scanSync({
    cwd: rootAbsPath,
    onlyFiles: true,
    followSymlinks: false,
    dot: false,
  });
  const hits = [...scanned].filter((rel) => resolvesInside(rootReal, join(rootAbsPath, rel)));
  globScanCache.set(key, hits);
  return hits;
}

// A symlinked file pointing outside the repo is never scanned — the same
// escape a symlinked directory would give if followSymlinks allowed it.
function resolvesInside(rootReal: string, path: string): boolean {
  let real: string;
  try {
    real = realpathSync(path);
  } catch {
    return false;
  }
  return real === rootReal || real.startsWith(rootReal + sep);
}

function matchesAny(repoRel: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => new Glob(pattern).match(repoRel));
}

function sourceRootRelOf(repoRel: string, sourceRoot: string): string | undefined {
  const segments = repoRel.split("/");
  for (let k = 1; k <= segments.length; k++) {
    if (new Glob(sourceRoot).match(segments.slice(0, k).join("/"))) {
      return segments.slice(k).join("/");
    }
  }
  return undefined;
}

function sourceHits(root: RepoRoot): Hit[] {
  const byRepoRel = new Map<string, Hit>();
  for (const sourceRoot of root.manifest.sourceRoots) {
    for (const repoRel of scanGlob(root.absPath, `${sourceRoot}/**/*.{ts,tsx}`)) {
      // First matching sourceRoot wins for overlapping sourceRoots.
      if (byRepoRel.has(repoRel)) continue;
      byRepoRel.set(repoRel, {
        repoRel,
        sourceRootRel: sourceRootRelOf(repoRel, sourceRoot),
      });
    }
  }
  return [...byRepoRel.values()];
}

function globHits(root: RepoRoot, globs: readonly string[]): Hit[] {
  const repoRels = new Set(globs.flatMap((glob) => scanGlob(root.absPath, glob)));
  return [...repoRels].map((repoRel) => ({ repoRel }));
}

// Security guards honour only these: a repo manifest must not be able to switch a security scan off for its own files.
export const SECURITY_GUARD_HONORED_EXCLUDES: readonly string[] = [
  "**/node_modules/**",
  "**/dist/**",
];

export type ScanOptions = {
  /** Security guards ignore manifest excludes beyond SECURITY_GUARD_HONORED_EXCLUDES. */
  readonly security?: boolean;
};

function effectiveExcludes(
  root: RepoRoot,
  options: ScanOptions | undefined,
): readonly string[] | undefined {
  if (options?.security !== true) return root.manifest.excludes;
  return (root.manifest.excludes ?? []).filter((pattern) =>
    SECURITY_GUARD_HONORED_EXCLUDES.includes(pattern),
  );
}

function afterExcludes(hits: readonly Hit[], excludes: readonly string[] | undefined): Hit[] {
  if (!excludes || excludes.length === 0) return [...hits];
  return hits.filter((hit) => !matchesAny(hit.repoRel, excludes));
}

function hasScanExtension(repoRel: string, extensions: readonly ScanExtension[]): boolean {
  return extensions.some((ext) => repoRel.endsWith(`.${ext}`));
}

function keepForSpec(hit: Hit, root: RepoRoot, spec: ScanSpec): boolean {
  if (!hasScanExtension(hit.repoRel, spec.extensions)) return false;
  if (root.kind === "framework" && spec.frameworkWithin) {
    return matchesAny(hit.repoRel, spec.frameworkWithin);
  }
  if (spec.scope === "source" && spec.within) {
    return hit.sourceRootRel !== undefined && matchesAny(hit.sourceRootRel, spec.within);
  }
  return true;
}

function scopeHitsOf(
  scope: ScanSpec["scope"],
  sourceSurfaceHits: readonly Hit[],
  testSurfaceHits: () => readonly Hit[],
): readonly Hit[] {
  if (scope === "source") return sourceSurfaceHits;
  if (scope === "tests") return testSurfaceHits();
  return [...sourceSurfaceHits, ...testSurfaceHits()];
}

function firstPerRepoRel(hits: readonly Hit[]): Hit[] {
  const seen = new Set<string>();
  return hits.filter((hit) => {
    if (seen.has(hit.repoRel)) return false;
    seen.add(hit.repoRel);
    return true;
  });
}

function scanRoot(spec: ScanSpec, root: RepoRoot, options?: ScanOptions): RootScan {
  const excludes = effectiveExcludes(root, options);
  const sourceSurfaceHits = afterExcludes(sourceHits(root), excludes);
  const testSurfaceHits = () => afterExcludes(globHits(root, root.manifest.testGlobs), excludes);
  const scopeHits = scopeHitsOf(spec.scope, sourceSurfaceHits, testSurfaceHits);
  const extraHits = afterExcludes(globHits(root, spec.extraGlobs ?? []), excludes);
  const files = firstPerRepoRel([...scopeHits, ...extraHits])
    .filter((hit) => keepForSpec(hit, root, spec))
    .map((hit) => join(root.absPath, hit.repoRel))
    .sort(compareByCodepoint);
  return { root, files, sourceSurface: sourceSurfaceHits.length };
}

export function keepsRootKind(spec: ScanSpec, root: RepoRoot): boolean {
  if (spec.kinds) return spec.kinds.includes(root.kind);
  return root.kind !== "tooling";
}

export function scanRoots(
  spec: ScanSpec,
  roots: readonly RepoRoot[],
  options?: ScanOptions,
): RootScan[] {
  return roots
    .filter((root) => keepsRootKind(spec, root))
    .map((root) => scanRoot(spec, root, options));
}

export function scanFiles(
  spec: ScanSpec,
  roots: readonly RepoRoot[],
  options?: ScanOptions,
): string[] {
  return [...new Set(scanRoots(spec, roots, options).flatMap((rootScan) => rootScan.files))].sort(
    compareByCodepoint,
  );
}
