import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { parseStoredMarker } from "./upgrade-marker-parse.ts";
import type { MarkerRead, UpgradeMarker } from "./upgrade-plan.ts";

export const CODEMOD_SUBDIR = "scripts/codemod";

export const CODEMOD_PACKAGE_NAME = "@cosmicdrift/kumiko-feature-ast";

export type UpgradeCliOut = {
  readonly log: (line: string) => void;
  readonly err: (line: string) => void;
};

export function findFeatureChangelogFiles(featuresDir: string): string[] {
  if (!existsSync(featuresDir)) return [];

  const files: string[] = [];
  const features = readdirSync(featuresDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  for (const name of features) {
    // Layout is detected per-package, not guessed from a naming convention:
    // enterprise packages keep changes.json under src/, framework's
    // bundled-features keep it flat. A name-prefix heuristic (e.g. "ai-*")
    // silently drops packages that don't match it.
    const srcLayout = join(featuresDir, name, "src", "changes.json");
    const flatLayout = join(featuresDir, name, "changes.json");
    const changelogPath = existsSync(srcLayout) ? srcLayout : flatLayout;
    if (existsSync(changelogPath)) files.push(changelogPath);
  }

  return files;
}

// Consumer-facing codemod scripts ship inside the published
// @cosmicdrift/kumiko-feature-ast package (src/scripts/codemod), not at the
// git repo root — only the installed package path exists in a consumer's
// node_modules after a plain npm/bun install.
export function findCodemodScriptsRoot(repoRoot: string): string | null {
  const local = join(repoRoot, "packages/feature-ast/src");
  if (existsSync(join(local, CODEMOD_SUBDIR))) {
    // If package.json exists, require it to be kumiko-feature-ast so a generic
    // monorepo `packages/feature-ast` cannot shadow the installed package.
    // Missing package.json (test fixtures / incomplete trees) keeps prior behavior.
    const pkgPath = join(repoRoot, "packages/feature-ast/package.json");
    if (existsSync(pkgPath)) {
      try {
        const pkg: unknown = JSON.parse(readFileSync(pkgPath, "utf8"));
        if (propertyOf(pkg, "name") === CODEMOD_PACKAGE_NAME) return local;
        // wrong name → fall through
      } catch {
        // unreadable → fall through
      }
    } else {
      return local;
    }
  }

  let dir = repoRoot;
  for (let i = 0; i < 10; i++) {
    const nmSrc = join(dir, "node_modules", CODEMOD_PACKAGE_NAME, "src");
    if (existsSync(join(nmSrc, CODEMOD_SUBDIR))) return nmSrc;
    const parent = join(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }

  return null;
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
export function resolveCodemodScriptAt(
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

export function writeUpgradeMarker(targetDir: string, marker: UpgradeMarker): void {
  const dir = join(targetDir, ".kumiko");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "upgrade-state.json"), `${JSON.stringify(marker, null, 2)}\n`, "utf-8");
}

// A missing marker is a bootstrap app that never ran `--apply`; an
// existing but unreadable one must not silently fall back to the installed
// version, or a bare `--apply` would skip every codemod in between.
export function readMarker(targetDir: string): MarkerRead {
  const markerPath = join(targetDir, ".kumiko", "upgrade-state.json");
  if (!existsSync(markerPath)) return { kind: "missing" };
  try {
    const marker = parseStoredMarker(JSON.parse(readFileSync(markerPath, "utf-8")));
    return marker === null ? { kind: "invalid" } : { kind: "ok", version: marker.version, marker };
  } catch {
    return { kind: "invalid" };
  }
}

// Writes what `rewrite` returns for the current CHANGELOG.md; undefined leaves it alone.
export function rewriteUpgradeChangelog(
  targetDir: string,
  rewrite: (existing: string | undefined) => string | undefined,
): void {
  const changelogPath = join(targetDir, "CHANGELOG.md");
  const content = rewrite(
    existsSync(changelogPath) ? readFileSync(changelogPath, "utf-8") : undefined,
  );
  if (content !== undefined) writeFileSync(changelogPath, content, "utf-8");
}

// null when no installed feature-ast ships the codemod scripts.
export function codemodResolverFor(from: {
  readonly repoRoot: string;
  readonly resolveFrom?: string | undefined;
}): ((codemodField: string) => string | null) | null {
  const own = from.resolveFrom === undefined ? null : findCodemodScriptsRoot(from.resolveFrom);
  const scriptsRoot = own ?? findCodemodScriptsRoot(from.repoRoot);
  if (scriptsRoot === null) return null;
  return (codemodField) => resolveCodemodScriptAt(scriptsRoot, codemodField);
}
