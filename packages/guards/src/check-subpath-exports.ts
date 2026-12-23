#!/usr/bin/env bun
/**
 * A published package that ships `src/<feature>/web.ts` must list `./<feature>/web` in its
 * package.json `exports`; otherwise every standalone app build fails with "Could not resolve".
 * Only "web" is checked: seeding/testing/constants subpaths are often internal on purpose.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type RepoCheck, reportResults, runRepoChecks } from "./_lib/guard-kit";
import { type RepoRoot, resolveRepoRoots } from "./_lib/roots";

const SUBPATH_NAMES = ["web"] as const;

function readPublishedExportKeys(pkgDir: string): ReadonlySet<string> | undefined {
  const pkgJsonPath = join(pkgDir, "package.json");
  if (!existsSync(pkgJsonPath)) return undefined;
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(pkgJsonPath, "utf-8"));
  } catch (error) {
    throw new Error(`${pkgJsonPath}: invalid JSON`, { cause: error });
  }
  // Without publishConfig.registry the package is never shipped, so subpath drift does not apply.
  const registry = propertyOf(propertyOf(manifest, "publishConfig"), "registry");
  if (typeof registry !== "string") return undefined;
  const exportsMap = propertyOf(manifest, "exports");
  return new Set(isPlainObject(exportsMap) ? Object.keys(exportsMap) : []);
}

// `undefined`: not a published package with sources, so there is nothing to check.
function missingSubpathExports(repoPath: string, entry: string) {
  const pkgDir = join(repoPath, "packages", entry);
  if (!statSync(pkgDir).isDirectory()) return undefined;
  const exportKeys = readPublishedExportKeys(pkgDir);
  const srcDir = join(pkgDir, "src");
  if (exportKeys === undefined || !existsSync(srcDir)) return undefined;
  // An unpublished feature folder needs no subpath exports either.
  const publishedFeatures = readdirSync(srcDir).filter(
    (feature) =>
      !feature.startsWith("_") &&
      statSync(join(srcDir, feature)).isDirectory() &&
      exportKeys.has(`./${feature}`),
  );
  return publishedFeatures.flatMap((feature) =>
    SUBPATH_NAMES.filter((sub) => !exportKeys.has(`./${feature}/${sub}`))
      .map((sub) => ({
        file: `packages/${entry}/src/${feature}/${sub}.ts`,
        line: 1,
        message: `"./${feature}/${sub}" is missing in packages/${entry}/package.json exports`,
      }))
      .filter(({ file }) => existsSync(join(repoPath, file))),
  );
}

export const check: RepoCheck = {
  name: "Subpath Exports",
  hint:
    "Add the missing subpath key to the package.json `exports` field, otherwise every " +
    'standalone app build fails with "Could not resolve" on that import.',
  run(roots: readonly RepoRoot[]) {
    const published = roots
      .flatMap((root) => {
        const packagesDir = join(root.absPath, "packages");
        if (!existsSync(packagesDir)) return [];
        return readdirSync(packagesDir).map((entry) => missingSubpathExports(root.absPath, entry));
      })
      .filter((missing) => missing !== undefined);
    return {
      violations: published.flat(),
      matchedFiles: published.length,
      notApplicable: published.length === 0,
    };
  },
};

if (import.meta.main) {
  const failed = reportResults(await runRepoChecks([check], resolveRepoRoots()));
  process.exit(failed > 0 ? 1 : 0);
}
