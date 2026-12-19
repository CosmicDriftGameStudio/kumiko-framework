/**
 * Raw-SQL inventory — shared allowlist + scanner for `guard-raw-sql`.
 * Scans TypeScript sources for escape-hatch patterns (`.unsafe()`,
 * `asRawClient()`, `DELETE FROM`, `.execute()`).
 *
 * Escape hatch for a justified raw-SQL call:
 *   // kumiko-lint-ignore raw-sql <reason>
 * on the call's own line or the line directly above. A bare tag with no
 * reason text after it does NOT suppress the finding. guard-raw-sql additionally
 * requires each (file, reason) to be frozen in `.kumiko-raw-sql-baseline.json`;
 * the hit carries `markerReason`/`markerLine` for that comparison.
 *
 * I/O: Bun.Glob + Bun.file; directoryExists uses node:fs (same as roots.ts).
 */
import { existsSync, statSync } from "node:fs";
import { type RepoRoot, sourceRootDirs } from "./roots";
import { analyzeSqlSource } from "./sql-inventory-ast";

/** POSIX path join without Node path module. */
function joinPath(base: string, ...segments: string[]): string {
  return [base, ...segments]
    .join("/")
    .replace(/\/+/g, "/")
    .replace(/\/\.\//g, "/");
}

export type SqlInventoryKind =
  "unsafe" | "asRawClient" | "tagged_write" | "delete_from" | "execute";

export type SqlInventoryHit = {
  readonly file: string;
  readonly line: number;
  readonly kind: SqlInventoryKind;
  readonly allowed: boolean;
  /** True when a `kumiko-lint-ignore raw-sql <reason>` marker suppresses this hit. */
  readonly markerSuppressed: boolean;
  /** Trimmed reason text of the suppressing marker; set iff markerSuppressed. */
  readonly markerReason?: string;
  /** 1-based line of the suppressing marker; set iff markerSuppressed. */
  readonly markerLine?: number;
  readonly snippet: string;
};

export type SqlInventoryReport = {
  readonly scannedAt: string;
  readonly root: string;
  readonly hits: readonly SqlInventoryHit[];
  /** Total files scanned across this repo's scan dirs — feeds the vacuity check. */
  readonly scannedFiles: number;
  readonly summary: {
    readonly total: number;
    readonly disallowed: number;
    readonly byKind: Readonly<Record<SqlInventoryKind, number>>;
    readonly byBucket: {
      readonly allowed: number;
      readonly tests: number;
      readonly marker: number;
      readonly disallowed: number;
    };
  };
};

/** Paths where `.unsafe()` / `asRawClient()` are permitted. */
export const RAW_SQL_ALLOWLIST: ReadonlyArray<RegExp> = [
  // Layout-agnostic: framework packages/... AND flat app src/... AND enterprise packages/<pkg>/...
  /(^|\/)(packages\/[^/]+\/)?src\/db\/queries\//,
  /(^|\/)(packages\/[^/]+\/)?src\/db\/migrate-runner\.ts$/,
  /(^|\/)(packages\/[^/]+\/)?src\/db\/schema-inspection\.ts$/,
  /(^|\/)(packages\/[^/]+\/)?src\/db\/render-ddl\.ts$/,
  /(^|\/)(packages\/[^/]+\/)?src\/db\/query\.ts$/,
  /(^|\/)(packages\/[^/]+\/)?src\/testing\//,
  /(^|\/)packages\/testing\/src\/helpers\//,
  // ponytail: explicit enumeration — a blanket regex would auto-allow any new .unsafe()
  /\/bundled-features\/src\/config\/db\/queries\/resolver\.ts$/,
  /\/bundled-features\/src\/custom-fields\/db\/queries\/field-access\.ts$/,
  /\/bundled-features\/src\/custom-fields\/db\/queries\/projection\.ts$/,
  /\/bundled-features\/src\/custom-fields\/db\/queries\/quota\.ts$/,
  /\/bundled-features\/src\/custom-fields\/db\/queries\/retention\.ts$/,
  /\/bundled-features\/src\/custom-fields\/db\/queries\/user-data-rights\.ts$/,
  /\/bundled-features\/src\/delivery\/db\/queries\/preferences\.ts$/,
  /\/bundled-features\/src\/form-draft\/db\/queries\/cleanup\.ts$/,
  /\/bundled-features\/src\/form-draft\/db\/queries\/draft-count\.ts$/,
  /\/bundled-features\/src\/form-draft\/db\/queries\/owned-file-refs\.ts$/,
  /\/bundled-features\/src\/secrets\/db\/queries\/read\.ts$/,
  /\/bundled-features\/src\/sessions\/db\/queries\/cleanup\.ts$/,
  /\/bundled-features\/src\/shared\/stream-tenant-backfill\.ts$/,
  /\/packages\/framework\/src\/engine\/steps\/unsafe-projection-/,
  // Own connection to the separate subject-keys database: kumiko_subject_keys is not event sourced.
  /\/packages\/framework\/src\/crypto\/pg-kms-adapter\.ts$/,
  /(^|\/)samples\/(apps|recipes)\/[^/]+\/src\/db\/queries\//,
  /\/bin\/commands\//,
  /\/scripts\/codemod-/,
  /\/__tests__\//,
  /\/bin\/_lib\//,
];

/** Escape-hatch tag. Must be followed by whitespace + a non-empty reason to suppress. */
const MARKER_TAG = "kumiko-lint-ignore raw-sql";
// Marker must appear in a // comment — string literals describing the hatch must not suppress.
const MARKER_WITH_REASON_RE = /(^|\s)\/\/\s*kumiko-lint-ignore raw-sql\s+(\S.*)$/;

const SKIP_PATH_PARTS = ["/node_modules/", "/dist/", "/.kumiko/"] as const;

const PATTERNS: ReadonlyArray<{
  readonly kind: SqlInventoryKind;
  readonly re: RegExp;
}> = [
  { kind: "delete_from", re: /DELETE\s+FROM/i },
  { kind: "execute", re: /\.execute\s*\(/ },
];

/** Only these kinds fail CI; delete_from/execute stay inventory-only. */
export const BLOCKING_SQL_KINDS: ReadonlyArray<SqlInventoryKind> = [
  "unsafe",
  "asRawClient",
  "tagged_write",
];

// A tagged template (`raw\`UPDATE ...\``) runs on a postgres.js runner without `.unsafe(`, so
// the patterns above never see it. The verb may sit on the line after the opening backtick.
const TAGGED_WRITE_RE =
  /(?<![\w$.])([\w$.]+)\s*`\s*(?:INSERT\s+INTO|UPDATE\s+[\w"]|DELETE\s+FROM|TRUNCATE\b)/i;
// Keywords that precede an untagged template literal, not a tag function.
const NOT_A_TAG = new Set([
  "return",
  "yield",
  "await",
  "case",
  "throw",
  "typeof",
  "in",
  "of",
  "else",
]);

function hasTaggedWrite(line: string, nextLine: string): boolean {
  const match = TAGGED_WRITE_RE.exec(`${line}\n${nextLine}`);
  // skip: the match must start on this line, the next line gets its own turn
  if (!match || match.index >= line.length) return false;
  return !NOT_A_TAG.has((match[1] ?? "").toLowerCase());
}

const TS_GLOB = new Bun.Glob("**/*.{ts,tsx}");
const SEEDS_DIR = "seeds";

// kumiko-platform deliberately returns no scan dirs (0 files) — its docs-samples tree needs its own allowlist review before this guard scans it (follow-up issue).
export function isSqlScanExcluded(root: RepoRoot): boolean {
  return root.name === "kumiko-platform";
}

export function sqlScanDirsFor(root: RepoRoot): readonly string[] {
  if (isSqlScanExcluded(root)) return [];
  const dirs = sourceRootDirs(root).map((dir) =>
    dir.slice(root.absPath.length).replace(/^\/+/, ""),
  );
  // Prod-boot seeds run with a raw runner in the system scope; a manifest must not leave them out.
  if (!dirs.includes(SEEDS_DIR) && directoryExists(joinPath(root.absPath, SEEDS_DIR))) {
    dirs.push(SEEDS_DIR);
  }
  return dirs;
}

function normalizePathForMatch(filePath: string): string {
  return filePath.startsWith("/") ? filePath : `/${filePath}`;
}

export function isRawSqlAllowed(filePath: string): boolean {
  const normalized = normalizePathForMatch(filePath);
  return RAW_SQL_ALLOWLIST.some((re) => re.test(normalized));
}

function isTestPath(filePath: string): boolean {
  return /\/__tests__\//.test(normalizePathForMatch(filePath));
}

function bucketFor(hit: SqlInventoryHit): "allowed" | "tests" | "marker" | "disallowed" {
  if (isTestPath(hit.file)) return "tests";
  if (hit.allowed) return "allowed";
  if (hit.markerSuppressed) return "marker";
  return "disallowed";
}

function shouldSkipRelativePath(rel: string): boolean {
  return SKIP_PATH_PARTS.some((part) => rel.includes(part));
}

function directoryExists(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isDirectory();
  } catch {
    return false;
  }
}

async function collectTsFiles(repoRoot: string, scanDirs: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const sub of scanDirs) {
    const cwd = joinPath(repoRoot, sub);
    if (!directoryExists(cwd)) continue;
    for await (const rel of TS_GLOB.scan({ cwd, onlyFiles: true })) {
      const normalized = rel.replace(/\0/g, "");
      if (!normalized || shouldSkipRelativePath(normalized)) continue;
      out.push(joinPath(sub, normalized));
    }
  }
  return out;
}

/** Strip a trailing/leading ignore-marker comment out of a reported snippet. */
function stripMarker(trimmed: string): string {
  const idx = trimmed.indexOf(MARKER_TAG);
  if (idx < 0) return trimmed;
  return trimmed.slice(0, idx).trimEnd();
}

type LineMarker = { readonly reason: string; readonly line: number };

// Documented hatch: marker on the call line or the line directly above.
// Each marker line suppresses at most one subsequent hit (consumed), so a
// second `.unsafe()` under the same comment is not silently covered.
function markerForLine(
  lines: readonly string[],
  i: number,
  consumedMarkers: Set<number>,
): LineMarker | undefined {
  const sameLineReason = MARKER_WITH_REASON_RE.exec(lines[i] ?? "")?.[2];
  if (sameLineReason !== undefined) return { reason: sameLineReason.trim(), line: i + 1 };
  if (i === 0) return undefined;
  const aboveReason = MARKER_WITH_REASON_RE.exec(lines[i - 1] ?? "")?.[2];
  const markerIdx = i - 1;
  if (aboveReason === undefined || consumedMarkers.has(markerIdx)) return undefined;
  consumedMarkers.add(markerIdx);
  return { reason: aboveReason.trim(), line: i };
}

function scanFileText(relPath: string, text: string, hits: SqlInventoryHit[]): void {
  const lines = text.split("\n");
  const { codeLines, escapes } = analyzeSqlSource(relPath, text);
  const consumedMarkers = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const trimmed = (lines[i] ?? "").trim();
    // Comments are blanked, so a comment-only line (or `/* x */ raw.unsafe(`) matches only code.
    const code = codeLines[i] ?? "";

    // The marker sits in a comment, which `code` no longer contains, so it is read from `lines`.
    const marker = markerForLine(lines, i, consumedMarkers);

    const matchedKinds = new Set<SqlInventoryKind>(
      escapes.filter((site) => site.line === i + 1).map((site) => site.kind),
    );
    for (const { kind, re } of PATTERNS) if (re.test(code)) matchedKinds.add(kind);
    if (hasTaggedWrite(code, codeLines[i + 1] ?? "")) matchedKinds.add("tagged_write");
    for (const kind of matchedKinds) {
      hits.push({
        file: relPath,
        line: i + 1,
        kind,
        allowed: isRawSqlAllowed(relPath),
        markerSuppressed: marker !== undefined,
        ...(marker !== undefined ? { markerReason: marker.reason, markerLine: marker.line } : {}),
        snippet: stripMarker(trimmed).slice(0, 120),
      });
    }
  }
}

export async function scanRepo(
  repoRoot: string,
  scanDirs: readonly string[],
): Promise<SqlInventoryReport> {
  const relFiles = await collectTsFiles(repoRoot, scanDirs);
  const hits: SqlInventoryHit[] = [];

  for (const rel of relFiles) {
    const abs = joinPath(repoRoot, rel);
    const text = await Bun.file(abs).text();
    scanFileText(rel, text, hits);
  }

  const byKind: Record<SqlInventoryKind, number> = {
    unsafe: 0,
    asRawClient: 0,
    tagged_write: 0,
    delete_from: 0,
    execute: 0,
  };
  let disallowed = 0;
  const byBucket = { allowed: 0, tests: 0, marker: 0, disallowed: 0 };
  for (const h of hits) {
    byKind[h.kind]++;
    const b = bucketFor(h);
    byBucket[b]++;
    if (b === "disallowed") disallowed++;
  }

  return {
    scannedAt: Temporal.Now.instant().toString(),
    root: repoRoot,
    hits,
    scannedFiles: relFiles.length,
    summary: {
      total: hits.length,
      disallowed,
      byKind,
      byBucket,
    },
  };
}
