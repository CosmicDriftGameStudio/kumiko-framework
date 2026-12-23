#!/usr/bin/env bun
/**
 * Guard: checks that `dispatcher.write("qn:literal:...")` calls in
 * custom screens reference valid write-handler QNs. Typos
 * in the QN would otherwise only surface at runtime as a 404.
 *
 * Validation in two stages:
 *   1. **Structural**: every QN must contain `:write:` — catches
 *      obvious typos ("feautre:write:create").
 *   2. **Against manifest**: if `feature-manifest.json` is in the repo root
 *      and contains `writeHandlers`, the guard matches against it.
 *
 * Usage:
 *   bun infra/guards/guard-write-handler-qns.ts
 */

import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { type Node, type SourceFile, SyntaxKind } from "ts-morph";
import { callExpressionsOf } from "./_lib/descendants-of-kind";
import { type AstGuard, runStandalone, type ScanSpec } from "./_lib/guard-kit";
import { toKebab, VALID_QN_RE } from "./_lib/qn";
import { type RepoRoot, resolveRepoRoots } from "./_lib/roots";

export { toKebab, VALID_QN_RE };

const ROOT = process.cwd();

const SCAN: ScanSpec = {
  scope: "source",
  extensions: ["tsx"],
  frameworkWithin: ["packages/*/src/**", "samples/**"],
};

// Tests intentionally use generic QNs such as dispatcher.write("x", {}).
const EXCLUDE = /(__tests__|\.test\.tsx$|\.integration\.tsx$|\/node_modules\/|\/dist\/)/;

/**
 * Reads writeHandlers per manifest found under each repo root, keyed by
 * the manifest's own directory. Stage-2 matching is subtree-scoped to that
 * directory — prevents cross-app false positives when a repo hosts several
 * independent sample apps, each with its own (or no) manifest.
 */
interface ManifestEntry {
  readonly baseDir: string;
  readonly known: Set<string>;
}

const MANIFEST_CANDIDATES = [
  "feature-manifest.json",
  "samples/apps/use-all-bundled/feature-manifest.json",
];

function readKnownQns(manifestPath: string): Set<string> {
  try {
    const raw = readFileSync(manifestPath, "utf-8");
    const manifest = JSON.parse(raw) as {
      readonly features?: ReadonlyArray<{
        readonly writeHandlers?: readonly string[];
      }>;
    };
    const known = new Set<string>();
    for (const f of manifest.features || []) {
      for (const qn of f.writeHandlers || []) known.add(qn);
    }
    return known;
  } catch (err) {
    console.warn(`[WARN] Manifest ${manifestPath} not readable: ${err}`);
    return new Set();
  }
}

function loadKnownQnsByRepo(roots: ReadonlyArray<RepoRoot>): Map<string, ManifestEntry[]> {
  const byRepo = new Map<string, ManifestEntry[]>();
  for (const repo of roots) {
    const entries = MANIFEST_CANDIDATES.map((rel) => path.join(repo.absPath, rel))
      .filter((manifestPath) => existsSync(manifestPath))
      .map((manifestPath) => ({
        baseDir: path.dirname(manifestPath),
        known: readKnownQns(manifestPath),
      }))
      .filter((entry) => entry.known.size > 0);
    if (entries.length > 0) byRepo.set(repo.absPath, entries);
  }
  return byRepo;
}

/** Picks the manifest whose base directory is the longest prefix of `filePath`. */
function findKnownQns(filePath: string, entries: ReadonlyArray<ManifestEntry>): Set<string> {
  const [best] = entries
    .filter((e) => filePath === e.baseDir || filePath.startsWith(`${e.baseDir}${path.sep}`))
    .sort((a, b) => b.baseDir.length - a.baseDir.length);
  return best?.known ?? new Set<string>();
}

/**
 * Extracts the literal value from a string literal, a backtick literal
 * without interpolation (`NoSubstitutionTemplateLiteral`) or a
 * `<literal> as T` cast. Backtick constants (`const QN = \`x:write:y\``)
 * used to be recognized only as a direct argument, not as a resolved
 * declaration.
 */
function literalValueOf(node: Node): string | undefined {
  if (
    node.isKind(SyntaxKind.StringLiteral) ||
    node.isKind(SyntaxKind.NoSubstitutionTemplateLiteral)
  ) {
    return node.getLiteralValue();
  }
  if (node.isKind(SyntaxKind.AsExpression)) {
    return literalValueOf(node.getExpression());
  }
  return undefined;
}

/** Resolve Handler-constant refs (`Handlers.foo`) to string literals when static. */
export function resolveWriteQnFromArg(node: Node): string | undefined {
  const direct = literalValueOf(node);
  if (direct !== undefined) return direct;

  if (!node.isKind(SyntaxKind.Identifier) && !node.isKind(SyntaxKind.PropertyAccessExpression)) {
    return undefined;
  }

  const symbol = node.getSymbol() ?? node.getType().getSymbol();
  if (!symbol) return undefined;

  for (const decl of symbol.getDeclarations()) {
    if (decl.isKind(SyntaxKind.PropertyAssignment) || decl.isKind(SyntaxKind.VariableDeclaration)) {
      const init = decl.getInitializer();
      const value = init ? literalValueOf(init) : undefined;
      if (value !== undefined) return value;
    }
  }

  return undefined;
}

/**
 * Scans a SourceFile for `dispatcher.write(<stringLiteral>, ...)`
 * or `<expr>.write(<stringLiteral>, ...)` calls.
 */
export function scanDispatcherWriteCalls(
  sf: SourceFile,
): Array<{ line: number; qn: string; snippet: string }> {
  return callExpressionsOf(sf).flatMap((call) => {
    const exprText = call.getExpression().getText();

    // `dispatcher.write(...)` or any `<obj>.write(...)` (an aliased
    // dispatcher is not necessarily named "dispatcher").
    const isDispatcherCall = exprText === "dispatcher.write";
    if (!isDispatcherCall && !exprText.endsWith(".write")) return [];

    // The first parameter must be a string literal — dynamic QNs (handler
    // constants, template literals) are not validated (they are either
    // type-safe or not checkable).
    const first = call.getArguments()[0];
    const qn = first ? resolveWriteQnFromArg(first) : undefined;
    if (qn === undefined) return [];

    // `.endsWith(".write")` also matches non-dispatcher writes:
    // `res.write(...)`, `stream.write(...)`, SSE `res.write("data: …")`.
    // Their argument is not a QN → it would otherwise be reported as an
    // "invalid QN format" false positive. Outside an explicit `dispatcher.write`
    // only check when the literal is a write QN (contains ":write:").
    if (!isDispatcherCall && !qn.includes(":write:")) return [];

    return [{ line: call.getStartLineNumber(), qn, snippet: call.getText().slice(0, 120) }];
  });
}

function qnProblem(qn: string, knownQns: ReadonlySet<string>): string | undefined {
  // Stage 1: structural validation
  if (!VALID_QN_RE.test(qn)) {
    return `invalid QN format: "${qn}" — must match "<feature>:write:<handler>"`;
  }
  // Stage 2: match against the manifest (if present).
  // The QN is normalized to kebab-case before the match, so that
  // camelCase and kebab-case inputs are treated the same.
  if (knownQns.size > 0 && !knownQns.has(toKebab(qn))) {
    return `unknown write handler: "${qn}" — not found in feature-manifest.json`;
  }
  return undefined;
}

export const guard: AstGuard = {
  name: "Write-Handler-QN Guard",
  scan: SCAN,
  hint: "Typo in the write-handler QN? Check feature name + handler name.",
  run(files, roots: readonly RepoRoot[] = resolveRepoRoots()) {
    const knownQnsByRepo = loadKnownQnsByRepo(roots);

    const violations = files
      .filter((sf) => !EXCLUDE.test(sf.getFilePath()))
      .flatMap((sf) => {
        const filePath = sf.getFilePath();
        const repo = roots.find((r) => filePath.startsWith(`${r.absPath}${path.sep}`));
        const knownQns = findKnownQns(filePath, knownQnsByRepo.get(repo?.absPath ?? "") ?? []);
        return scanDispatcherWriteCalls(sf).flatMap((hit) => {
          const message = qnProblem(hit.qn, knownQns);
          if (message === undefined) return [];
          return [{ file: path.relative(ROOT, filePath), line: hit.line, message }];
        });
      });

    // Info log when no manifest was loaded — not an error, but
    // the guard then runs with the structural check only.
    if (knownQnsByRepo.size === 0 && violations.length === 0) {
      console.warn(
        "  [INFO] No feature-manifest.json with writeHandlers found — structural check only.",
      );
    }

    return { violations };
  },
};

if (import.meta.main) runStandalone(guard);
