#!/usr/bin/env bun
/**
 * Single-Runtime-Instance Guard.
 *
 * A Kumiko runtime library resolved at two versions in one bun.lock (a nested
 * copy under a feature package next to the top-level install) loads twice in
 * one process: two registries, two module singletons. This flags every
 * Kumiko-scoped package with more than one distinct resolved version unless
 * its `kumiko.runtime` marker says dev/tooling/test (those never share a
 * process with the app runtime). A package with no marker, or one not
 * installed, is treated as runtime — fail closed.
 *
 * Copies nested under a dev/tooling/test-marked ancestor (e.g. kumiko-guards >
 * kumiko-cli > kumiko-framework) belong to the dev-tool subtree, not the app
 * process: they are ignored, and drift is judged on the remaining entries. An
 * ancestor without marker does not protect its subtree.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type LockPackage, readLockfilePackages } from "./_lib/bun-lock-packages";
import { type RepoCheck, reportResults, runRepoChecks } from "./_lib/guard-kit";
import { type RepoRoot, resolveRepoRoots } from "./_lib/roots";
import { ALL_RUNTIMES } from "./runtime-isolation-classify";

const KUMIKO_PACKAGE_SCOPES: readonly string[] = ["@cosmicdrift/", "@cosmicdriftgamestudio/"];
const WORKSPACE_VERSION_PREFIX = "workspace:";
const EXEMPT_MARKERS: ReadonlySet<string> = new Set(["dev", "tooling", "test"]);

function isKumikoPackage(name: string): boolean {
  return KUMIKO_PACKAGE_SCOPES.some((scope) => name.startsWith(scope));
}

// Node-style lookup: the parent workspace hoists installs above the repo root.
function findInstalledManifest(rootAbsPath: string, packageName: string): string | undefined {
  let dir = rootAbsPath;
  for (;;) {
    const pkgPath = join(dir, "node_modules", packageName, "package.json");
    if (existsSync(pkgPath)) return pkgPath;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function readRuntimeMarker(rootAbsPath: string, packageName: string): string | undefined {
  const pkgPath = findInstalledManifest(rootAbsPath, packageName);
  if (pkgPath === undefined) return undefined;
  try {
    const manifest: unknown = JSON.parse(readFileSync(pkgPath, "utf8"));
    const marker = propertyOf(propertyOf(manifest, "kumiko"), "runtime");
    return typeof marker === "string" && ALL_RUNTIMES.has(marker) ? marker : undefined;
  } catch {
    return undefined;
  }
}

// A copy lives in the dev-tool subtree when any ancestor segment of its lockKey is dev/tooling/test-marked.
function lockKeyAncestors(lockKey: string): string[] {
  const names: string[] = [];
  const segments = lockKey.split("/");
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i] ?? "";
    if (segment.startsWith("@") && i + 1 < segments.length) {
      names.push(`${segment}/${segments[i + 1]}`);
      i++;
    } else {
      names.push(segment);
    }
  }
  return names.slice(0, -1);
}

function groupByName(packages: readonly LockPackage[]): Map<string, LockPackage[]> {
  const byName = new Map<string, LockPackage[]>();
  for (const pkg of packages) {
    if (pkg.version.startsWith(WORKSPACE_VERSION_PREFIX) || !isKumikoPackage(pkg.name)) continue;
    const group = byName.get(pkg.name) ?? [];
    group.push(pkg);
    byName.set(pkg.name, group);
  }
  return byName;
}

function versionDrift(root: RepoRoot, packages: readonly LockPackage[]) {
  const markerCache = new Map<string, string | undefined>();
  const markerOf = (name: string): string | undefined => {
    if (!markerCache.has(name)) markerCache.set(name, readRuntimeMarker(root.absPath, name));
    return markerCache.get(name);
  };
  const isExempt = (name: string): boolean => EXEMPT_MARKERS.has(markerOf(name) ?? "");

  return [...groupByName(packages)].flatMap(([name, allEntries]) => {
    if (isExempt(name)) return [];
    const entries = allEntries.filter((e) => !lockKeyAncestors(e.lockKey).some(isExempt));
    const versionCount = new Set(entries.map((e) => e.version)).size;
    if (versionCount < 2) return [];
    const nested = entries.filter((e) => e.lockKey !== name);
    const versions = entries.map((e) => `${e.version} (${e.lockKey})`).join(", ");
    return [
      {
        file: "bun.lock",
        line: Math.min(...(nested.length > 0 ? nested : entries).map((e) => e.line)),
        message: `${name} [${markerOf(name) ?? "no kumiko.runtime marker"}] resolves at ${versionCount} versions in ${root.name}: ${versions}`,
      },
    ];
  });
}

export const check: RepoCheck = {
  name: "Single-Runtime-Instance Guard",
  hint:
    "A runtime/client/prod Kumiko package resolves at more than one version in bun.lock, so two " +
    "instances load in one process. Align the dependency ranges so one version satisfies all " +
    'dependents, or pin it via root `overrides`. Packages marked kumiko.runtime "dev", "tooling" ' +
    'or "test", and copies nested under such a package, are exempt.',
  run(roots: readonly RepoRoot[]) {
    const locks = roots.flatMap((root) => {
      const lock = readLockfilePackages(root.absPath);
      return lock === undefined ? [] : [{ root, lock }];
    });
    const violations = locks.flatMap(({ root, lock }) => {
      if (lock.ok) return versionDrift(root, lock.packages);
      const message = `bun.lock could not be parsed (${root.name}): ${lock.detail}. Regenerate bun.lock with bun install.`;
      return [{ file: "bun.lock", line: 1, message }];
    });
    return { violations, matchedFiles: locks.length, notApplicable: locks.length === 0 };
  },
};

if (import.meta.main) {
  const failed = reportResults(await runRepoChecks([check], resolveRepoRoots()));
  process.exit(failed > 0 ? 1 : 0);
}
