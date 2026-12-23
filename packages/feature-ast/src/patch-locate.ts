// Where things are in a feature file: the defineFeature setup callback, the
// r.* call behind a PatternId, and line boundaries.

import { type CallExpression, type Node, type SourceFile, SyntaxKind } from "ts-morph";
import type { PatternId } from "./patch.ts";
import { callMatchesId } from "./pattern-id-matchers.ts";

export function findSetupCallback(
  sourceFile: SourceFile,
): { call: CallExpression; body: Node } | undefined {
  for (const stmt of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (stmt.getExpression().getText() !== "defineFeature") continue;
    const setupArg = stmt.getArguments()[1];
    if (!setupArg) continue;
    const arrow = setupArg.asKind(SyntaxKind.ArrowFunction);
    if (!arrow) continue;
    return { call: stmt, body: arrow.getBody() };
  }
  return undefined;
}

/**
 * Singleton kinds: a feature has at most one of each. The Boot-Validator
 * rejects features that declare two `r.requires(...)` etc. — the patcher
 * asserts the same invariant so a corrupt source file produces an
 * explicit error here, not a silent first-match win.
 *
 * Exported so the pattern-library tests + downstream consumers
 * (Designer, AI-Builder) share one source-of-truth — duplicating this
 * set would let the library's `singleton: true` flags drift silently
 * from the patcher's enforcement.
 */
export const SINGLETON_KINDS: ReadonlySet<PatternId["kind"]> = new Set([
  "requires",
  "optionalRequires",
  "readsConfig",
  "systemScope",
  "toggleable",
  "describe",
  "uiHints",
  "config",
  "translations",
  "authClaims",
  // Tree-Actions slot — at-most-one per feature, mirrors the registrar's
  // only-once-guard in define-feature.ts.
  "treeActions",
]);

// The pattern kind `useExtension` is stored by Studio, so it keeps its name while the verb is applyExtension.
function registrarMethodOf(kind: PatternId["kind"]): string {
  return kind === "useExtension" ? "applyExtension" : kind;
}

/**
 * Return the CallExpression in the setup callback whose call shape
 * matches the given id. Reads the call arguments structurally — same
 * paths the parser walks, no re-parsing through extractors.ts (would
 * be redundant work).
 *
 * For singleton kinds (requires, toggleable, etc.) the patcher
 * additionally asserts that the file contains AT MOST one matching
 * call. Two calls of the same singleton kind would let the first-match
 * silently win; we'd rather throw so Designer/AI surfacing the corrupt
 * feature can fix it explicitly.
 */
export function findCallForId(sourceFile: SourceFile, id: PatternId): CallExpression | undefined {
  const setup = findSetupCallback(sourceFile);
  if (!setup) return undefined;
  const registrarParam = setup.call
    .getArguments()[1]
    ?.asKind(SyntaxKind.ArrowFunction)
    ?.getParameters()[0]
    ?.getName();
  if (!registrarParam) return undefined;

  const matches = setup.body.getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => {
    const propAccess = call.getExpression().asKind(SyntaxKind.PropertyAccessExpression);
    return (
      propAccess?.getExpression().getText() === registrarParam &&
      propAccess.getName() === registrarMethodOf(id.kind) &&
      callMatchesId(call, id)
    );
  });

  if (SINGLETON_KINDS.has(id.kind) && matches.length > 1) {
    throw new Error(
      `findCallForId: ${id.kind} is a singleton but ${matches.length} calls were found — feature file is corrupt`,
    );
  }
  return matches[0];
}

export function lineStart(sourceFile: SourceFile, pos: number): number {
  const text = sourceFile.getFullText();
  let i = pos;
  while (i > 0 && text[i - 1] !== "\n") i--;
  return i;
}

export function lineEnd(sourceFile: SourceFile, pos: number): number {
  const text = sourceFile.getFullText();
  let i = pos;
  while (i < text.length && text[i] !== "\n") i++;
  return i;
}

// Used only in error messages — stringifies kind + identifying fields
// in a `kind(field=value, ...)` shape for at-a-glance debugging.
export function describeId(id: PatternId): string {
  const fields = Object.entries(id)
    .filter(([key]) => key !== "kind")
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(", ");
  return `${id.kind}(${fields})`;
}
