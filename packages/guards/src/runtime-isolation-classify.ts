// Pure classification helpers for the runtime-isolation guard.
//
// Extracted from `check-runtime-isolation.ts` so the regex/path logic
// can be unit-tested in isolation. The orchestration (ts-morph,
// process.exit, file walks) stays in the script.
//
// Why: the path-pattern table has historically had quiet bugs
// (e.g. `\/scripts\/` did not match `scripts/foo.ts` at repo-root,
// silently misclassifying tooling files as `runtime`). The unit-tests
// in `__tests__/runtime-isolation-classify.test.ts` lock the
// classification rules down so future edits trip a test, not a
// production drift.

import { closeSync, existsSync, openSync, readFileSync, readSync } from "node:fs";
import * as path from "node:path";
import { toEffectivePath } from "./runtime-isolation-imports";

const RUNTIME_KINDS = ["runtime", "client", "prod", "dev", "tooling", "test"] as const;

export type Runtime = (typeof RUNTIME_KINDS)[number];

export const ALL_RUNTIMES: ReadonlySet<string> = new Set(RUNTIME_KINDS);

function isRuntime(value: unknown): value is Runtime {
  return typeof value === "string" && ALL_RUNTIMES.has(value);
}

export const COMPAT: Record<Runtime, ReadonlySet<Runtime>> = {
  runtime: new Set(["runtime", "client", "prod"]),
  client: new Set(["client"]),
  prod: new Set(["runtime", "client", "prod"]),
  dev: new Set(["runtime", "client", "prod", "dev", "tooling"]),
  tooling: new Set(["runtime", "client", "prod", "dev", "tooling", "test"]),
  test: new Set(["runtime", "client", "prod", "dev", "tooling", "test"]),
};

// First match wins, so the test rules stay ahead of the tooling and client carve-outs.
const PATH_RULES: readonly (readonly [RegExp, Runtime])[] = [
  [/\/(__tests__|testing)\//, "test"],
  [/\/testing\.tsx?$/, "test"],
  [/\.(test|integration|e2e|spec)\.[tj]sx?$/, "test"],
  // Playwright suites live in e2e/ at the repo root, next to a package or a
  // sample and import kumiko-testing/e2e; without this rule they read as
  // runtime code importing the test tier. Deliberately not any nested e2e/.
  [/^(?:e2e|packages\/[^/]+\/e2e|samples\/(?:.+\/)?e2e)\//, "test"],
  [/(?:^|\/)scripts\//, "tooling"],
  [/(?:^|\/)bin\//, "tooling"],
  [/\/drizzle\/[^/]+\.ts$/, "tooling"],
  [/\/drizzle\.config\.[tj]s$/, "tooling"],

  // Shared UI types are used by both client and runtime. In the kumiko isolation
  // model, "client" is the most permissive production category that "runtime"
  // can also import.
  [/(?:^|\/)ui-types\//, "client"],

  // Same reasoning, two more shapes: a `web.ts`/`web/` subpath is the
  // established convention (locale-de, locale-es, locale-fr, locale-it, bundled-features) for the
  // client-safe slice of an otherwise `"runtime"`-marked package — the
  // package.json marker classifies the whole package, this carves the
  // deliberately-named exception back out. Deliberately workspace-wide (any
  // repo, any depth), not framework-only: app repos' own `src/features/*/web/`
  // dirs follow the identical convention. `time`/`utils`/`engine/types`/`errors`/`auth`
  // are framework's other isomorphic exports (published as their own subpath
  // exports, empirically zero Node-only or cross-module value imports, same
  // shape as `ui-types`). Scoped to `packages/framework/src/` specifically —
  // `utils`/`errors` are common enough directory names elsewhere that a
  // repo-wide match risks misclassifying an unrelated server-only folder in
  // some other package.
  [/(?:^|\/)web\//, "client"],
  [/\/web\.tsx?$/, "client"],
  // After the web/ carve-out: client code under web/dev/ must stay client.
  [/(?:^|\/)dev\//, "dev"],
  [/^packages\/framework\/src\/(?:time|utils|engine\/types|errors|auth)\//, "client"],

  // More single-file carve-outs, same "package marker is coarser than the
  // file" shape, verified case by case rather than by a directory
  // convention:
  //  - locale-{de,es,fr,it}/src/strings.ts: pure string-constant data (zero
  //    imports), re-exported by the already-client `web.ts` sibling in the
  //    same package but shadowed by the package's own `"runtime"` marker.
  [/^packages\/locale-(?:de|es|fr|it)\/src\/strings\.ts$/, "client"],
  //  - dev-server/src/env-schema.ts: a zod-only schema, no dev-server-
  //    internal imports — safe to carve out on its own.
  [/^packages\/dev-server\/src\/env-schema\.ts$/, "client"],
];

/**
 * Classify a file by its path relative to the repo root. Returns null
 * if no path-pattern matched (caller falls back to workspace / default).
 *
 * Pure function — accepts a repo-relative path string, no I/O.
 */
export function classifyByPath(repoRelativePath: string): Runtime | null {
  const rel = repoRelativePath.replace(/\\/g, "/");
  return PATH_RULES.find(([pattern]) => pattern.test(rel))?.[1] ?? null;
}

/**
 * App-repo browser bundle entry, mirroring the naming convention apps use
 * for `kumiko-build` entries (`resolveClientEntries` in kumiko-framework's
 * `packages/server-runtime/src/build-prod-bundle.ts`): `src/client.tsx`/
 * `src/client.ts` (single-entry) or `src/client-<suffix>.tsx?` (declared via
 * package.json `kumiko.clientEntries`; no longer auto-discovered
 * by this filename alone). Framework/enterprise packages never match —
 * their sources live under `packages/*\/src/`, not a repo-root `src/`. Kept
 * independent of the framework's own regex (cross-package import would be a
 * build-vs-lint layering violation) — if apps stop following this naming
 * convention, this drifts and needs a matching update. Entries the app
 * declares itself (`readDeclaredClientEntries`) count in addition, so a
 * `./src/admin/index.tsx` entry is classified as browser code too.
 */
export function isClientEntryPath(
  repoRelativePath: string,
  declaredEntries: ReadonlySet<string> = new Set(),
): boolean {
  const rel = repoRelativePath.replace(/\\/g, "/");
  return declaredEntries.has(rel) || /^src\/client(-[a-z][a-z0-9-]*)?\.tsx?$/.test(rel);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses `kumiko.clientEntry` / `kumiko.clientEntries[].sourceFile` out of a
 * package.json value into repo-relative paths. Parsed locally instead of
 * importing the build's resolver (layering: lint must not depend on
 * server-runtime); anything malformed is ignored — `kumiko build` owns
 * rejecting it.
 */
export function parseDeclaredClientEntries(packageJson: unknown): ReadonlySet<string> {
  const kumiko = isRecord(packageJson) ? packageJson["kumiko"] : undefined;
  if (!isRecord(kumiko)) return new Set();
  const multi = kumiko["clientEntries"];
  const sources: unknown[] = [
    kumiko["clientEntry"],
    ...(Array.isArray(multi)
      ? multi.map((entry) => (isRecord(entry) ? entry["sourceFile"] : undefined))
      : []),
  ];
  return new Set(
    sources
      .filter((source): source is string => typeof source === "string")
      .map((source) => path.posix.normalize(source.replace(/\\/g, "/"))),
  );
}

export function readDeclaredClientEntries(repoAbsPath: string): ReadonlySet<string> {
  const file = path.join(repoAbsPath, "package.json");
  if (!existsSync(file)) return new Set();
  try {
    return parseDeclaredClientEntries(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return new Set();
  }
}

const DIRECTIVE_HEAD_BYTES = 600;
const DIRECTIVE_HEAD_LINES = 8;

export type HeadReader = (filePath: string) => string | null;

// Reads only the file head, so classifying a large source file does not pull
// it fully into memory.
export function readFileHead(filePath: string): string | null {
  let fd: number;
  try {
    fd = openSync(filePath, "r");
  } catch {
    return null;
  }
  try {
    const buffer = Buffer.alloc(DIRECTIVE_HEAD_BYTES);
    const bytesRead = readSync(fd, buffer, 0, DIRECTIVE_HEAD_BYTES, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/**
 * Classify a file by its top-of-file `// @runtime <kind>` directive.
 * Reads the first 600 bytes only (cap blast radius on huge files).
 */
export function classifyByDirective(
  filePath: string,
  readHead: HeadReader = readFileHead,
): Runtime | null {
  const head = readHead(filePath);
  return head === null ? null : directiveInHead(head);
}

export function directiveInHead(head: string): Runtime | null {
  const declared = head
    .split("\n")
    .slice(0, DIRECTIVE_HEAD_LINES)
    .map((line) => line.match(/\/\/\s*@runtime\s+(\w+)/)?.[1]);
  return declared.find(isRuntime) ?? null;
}

export type DirectiveClassifier = (filePath: string) => Runtime | null;

/**
 * Per-run memo of `classifyByDirective`: the guard classifies each file in
 * several passes (client reachability, then violations), and each pass would
 * otherwise re-read the same head. Created per run, not module-global, so
 * tests stay isolated.
 */
export function createDirectiveClassifier(
  readHead: HeadReader = readFileHead,
): DirectiveClassifier {
  const cache = new Map<string, Runtime | null>();
  return (filePath) => {
    const cached = cache.get(filePath);
    if (cached !== undefined) return cached;
    const result = classifyByDirective(filePath, readHead);
    cache.set(filePath, result);
    return result;
  };
}

/**
 * Walk upward from `filePath` looking for the nearest package.json that
 * carries a `kumiko.runtime` marker. Stops at `repoRoot`. Caches per
 * directory in the supplied map so a long scan only reads each
 * package.json once.
 */
export function findWorkspaceRuntime(
  filePath: string,
  repoRoot: string,
  cache: Map<string, Runtime | null>,
): Runtime | null {
  let dir = path.dirname(filePath);
  // Includes repoRoot itself: a single-package consumer repo keeps its marker there.
  while (dir.startsWith(repoRoot)) {
    const r = readWorkspaceRuntime(dir, cache);
    if (r) return r;
    // Stop at the first package.json — don't fall through to a parent
    // workspace that happens to have a marker.
    try {
      readFileSync(path.join(dir, "package.json"), "utf8");
      return null;
    } catch {
      // No package.json here — keep climbing.
    }
    if (dir === repoRoot) break;
    dir = path.dirname(dir);
  }
  return null;
}

export function declaredRuntime(packageJson: unknown): Runtime | null {
  const kumiko = isRecord(packageJson) ? packageJson["kumiko"] : undefined;
  const runtime = isRecord(kumiko) ? kumiko["runtime"] : undefined;
  return isRuntime(runtime) ? runtime : null;
}

function readWorkspaceRuntime(dir: string, cache: Map<string, Runtime | null>): Runtime | null {
  const cached = cache.get(dir);
  if (cached !== undefined) return cached;
  let result: Runtime | null = null;
  try {
    result = declaredRuntime(JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")));
  } catch {
    // package.json missing or unreadable — unmarked
  }
  cache.set(dir, result);
  return result;
}

/**
 * Compose the classification layers (directive > path > workspace >
 * client-reachability > default) into one call. The cache is owned by the
 * caller so a single scan amortizes the workspace-lookup across files.
 *
 * `clientReachable` only ever promotes the *default* — a file with an
 * explicit directive, a matched path pattern, or a workspace marker keeps
 * that classification regardless of reachability. This is what lets a
 * framework file explicitly marked `"runtime"` (e.g. `engine/index.ts`) stay
 * "runtime" even when a client bundle reaches it — which is exactly the
 * violation this guard needs to see, not paper over.
 */
export function classify(
  filePath: string,
  repoRoot: string,
  workspaceCache: Map<string, Runtime | null>,
  clientReachable?: ReadonlySet<string>,
  directiveOf: DirectiveClassifier = (file) => classifyByDirective(file),
): Runtime {
  const effectivePath = toEffectivePath(filePath);

  const rel = path.relative(repoRoot, effectivePath);
  return (
    directiveOf(effectivePath) ??
    classifyByPath(rel) ??
    findWorkspaceRuntime(effectivePath, repoRoot, workspaceCache) ??
    (clientReachable?.has(effectivePath) ? "client" : undefined) ??
    "runtime"
  );
}
