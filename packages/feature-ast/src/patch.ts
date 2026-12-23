// Patch operations: apply add/replace/remove/update changes to a feature-file's
// SourceFile in-place, working at the r.*-call granularity. Custom code
// (helpers, comments, imports, anything between calls) survives every
// patch unchanged — the patcher only touches the spans it owns.
//
// **Identity model — Natural-Key:** patterns are addressed by the
// human-readable name they carry: entity-name, handler-name, nav-id,
// hook-target+type, etc. Reorders and re-renderings don't break IDs;
// renames are explicit (remove old → add new). For the few singleton
// patterns (toggleable, requires, systemScope) the kind itself is the
// key — a feature has at most one of each.
//
// **Position semantics:**
//   - addPattern → appended at the end of the setup callback
//   - replacePattern → in place, same indentation as the original call
//   - removePattern → call + leading blank-line whitespace gone
//   - updatePattern → only the named header properties of a handler's
//     inline object literal change; everything else, comments included,
//     stays byte-identical (no re-render)
//
// **Renderer-driven output.** Every pattern lands in canonical Object-
// Form (single-arg literal, see render.ts). Existing patterns in legacy
// positional form get converted on replace; new patterns start
// canonical. Schema-Version-Header is the renderer's responsibility.
//
// **Comment-Preservation — known limitation.** Inline comments INSIDE a
// pattern (e.g. `// reason: legacy field` on an entity field property)
// are LOST on replace, because the renderer regenerates the call from
// the parsed FeaturePattern, which doesn't carry comment-trivia.
// Comments BETWEEN patterns (helper-functions, top-of-feature notes,
// imports) survive every patch — only comments authored on lines the
// patcher rewrites are dropped. Tracked as a future-work item: see
// roadmap C-Notes for the canonical-comment-attach Pattern that would
// preserve prefixed `// kumiko-comment:` markers across roundtrips.

import { type SourceFile, SyntaxKind } from "ts-morph";
import { isBlankOrComment, updatePattern } from "./patch-header-update.ts";
import {
  describeId,
  findCallForId,
  findSetupCallback,
  lineEnd,
  lineStart,
} from "./patch-locate.ts";
import type {
  FeaturePattern,
  QueryHandlerPattern,
  StreamHandlerPattern,
  WriteHandlerPattern,
} from "./patterns.ts";
import { indent, PATTERN_INDENT, renderPattern } from "./render.ts";

// =============================================================================
// PatternId — natural-key per pattern kind
// =============================================================================

/**
 * Identifier used by replace/remove. Discriminated union: each pattern
 * kind names the property the patcher must match against. Adding a new
 * pattern kind requires a new entry here so the type system forces the
 * call-site to think about identity (or fall through to "first call of
 * this kind" via the singleton helpers below).
 */
export type PatternId =
  | { readonly kind: "entity"; readonly entityName: string }
  | { readonly kind: "relation"; readonly entityName: string; readonly relationName: string }
  | { readonly kind: "nav"; readonly id: string }
  | { readonly kind: "workspace"; readonly id: string }
  | { readonly kind: "screen"; readonly id: string }
  | { readonly kind: "writeHandler"; readonly handlerName: string }
  | { readonly kind: "queryHandler"; readonly handlerName: string }
  | { readonly kind: "streamHandler"; readonly handlerName: string }
  | {
      readonly kind: "hook";
      readonly hookType: string;
      readonly target: string | { readonly allOf: string };
    }
  | { readonly kind: "metric"; readonly shortName: string }
  | { readonly kind: "secret"; readonly shortName: string }
  | { readonly kind: "secretNamespace"; readonly shortName: string }
  | { readonly kind: "claimKey"; readonly shortName: string }
  | { readonly kind: "referenceData"; readonly entityName: string }
  | { readonly kind: "useExtension"; readonly extensionName: string; readonly entityName: string }
  | { readonly kind: "job"; readonly jobName: string }
  | { readonly kind: "notification"; readonly notificationName: string }
  | { readonly kind: "httpRoute"; readonly method: string; readonly path: string }
  | { readonly kind: "projection"; readonly name: string }
  | { readonly kind: "multiStreamProjection"; readonly name: string }
  | { readonly kind: "defineEvent"; readonly eventName: string }
  | { readonly kind: "extendsRegistrar"; readonly extensionName: string }
  // Singleton patterns — only one per feature, kind alone identifies them.
  | { readonly kind: "requires" }
  | { readonly kind: "optionalRequires" }
  | { readonly kind: "readsConfig" }
  | { readonly kind: "systemScope" }
  | { readonly kind: "toggleable" }
  | { readonly kind: "describe" }
  | { readonly kind: "uiHints" }
  | { readonly kind: "config" }
  | { readonly kind: "translations" }
  | { readonly kind: "authClaims" }
  | { readonly kind: "treeActions" };

// =============================================================================
// Change ops — generic apply API
// =============================================================================

// Header-field keys per handler kind, derived from the pattern types so an
// added/renamed field changes these automatically.
export type WriteHandlerHeaderKey = Exclude<
  keyof WriteHandlerPattern,
  "kind" | "source" | "handlerName" | "schemaSource" | "handlerBody"
>;
export type QueryHandlerHeaderKey = Exclude<
  keyof QueryHandlerPattern,
  "kind" | "source" | "handlerName" | "schemaSource" | "handlerBody"
>;
export type StreamHandlerHeaderKey = Exclude<
  keyof StreamHandlerPattern,
  "kind" | "source" | "handlerName" | "schemaSource" | "handlerBody"
>;

// One member per handler kind so `set`/`unset` are typed against that
// kind's actual header fields.
export type HandlerHeaderUpdate =
  | {
      readonly op: "update";
      readonly id: Extract<PatternId, { readonly kind: "writeHandler" }>;
      readonly set: Partial<Pick<WriteHandlerPattern, WriteHandlerHeaderKey>>;
      readonly unset?: readonly Exclude<WriteHandlerHeaderKey, "access">[];
    }
  | {
      readonly op: "update";
      readonly id: Extract<PatternId, { readonly kind: "queryHandler" }>;
      readonly set: Partial<Pick<QueryHandlerPattern, QueryHandlerHeaderKey>>;
      readonly unset?: readonly Exclude<QueryHandlerHeaderKey, "access">[];
    }
  | {
      readonly op: "update";
      readonly id: Extract<PatternId, { readonly kind: "streamHandler" }>;
      readonly set: Partial<Pick<StreamHandlerPattern, StreamHandlerHeaderKey>>;
      readonly unset?: readonly Exclude<StreamHandlerHeaderKey, "access">[];
    };

export type PatternChange =
  | { readonly op: "add"; readonly pattern: FeaturePattern }
  | { readonly op: "replace"; readonly id: PatternId; readonly pattern: FeaturePattern }
  | { readonly op: "remove"; readonly id: PatternId }
  | HandlerHeaderUpdate;

/**
 * Apply a sequence of changes to the source file in-place. The list is
 * processed in order; replace/remove failures (id not found) throw so
 * callers can react explicitly — silent no-ops would mask design bugs
 * in the Designer/AI generator. Adds always succeed.
 *
 * The function does NOT save the file — `sourceFile.saveSync()` (or the
 * caller's persistence layer) is expected to follow.
 */
export function applyChanges(sourceFile: SourceFile, changes: readonly PatternChange[]): void {
  for (const change of changes) {
    switch (change.op) {
      case "add":
        addPattern(sourceFile, change.pattern);
        break;
      case "replace":
        replacePattern(sourceFile, change.id, change.pattern);
        break;
      case "remove":
        removePattern(sourceFile, change.id);
        break;
      case "update":
        updatePattern(sourceFile, change);
        break;
      default: {
        const _exhaustive: never = change;
        throw new Error(`applyChanges: unknown op ${String(_exhaustive)}`);
      }
    }
  }
}

// =============================================================================
// Add
// =============================================================================

/**
 * Low-level escape hatch: append a hand-built FeaturePattern at the end
 * of the setup callback's body. **Prefer the typed `add{Kind}` methods
 * on `createFeaturePatcher(sf)`** — they take natural args, build the
 * FeaturePattern internally, and avoid SourceLocation boilerplate.
 *
 * Use this directly when:
 *   - Migrating a parsed pattern from another file (already-built
 *     FeaturePattern object on hand)
 *   - The pattern kind isn't yet covered by a typed `add{Kind}`
 *
 * The pattern is rendered (canonical Object-Form) and inserted as the
 * last statement, separated from the previous one by a blank line —
 * biome-stable formatting that matches the renderFeatureFile output.
 */
export function addPattern(sourceFile: SourceFile, pattern: FeaturePattern): void {
  const setup = findSetupCallback(sourceFile);
  if (!setup) {
    throw new Error("addPattern: no defineFeature(name, (r) => { ... }) call found");
  }
  const body = setup.body;
  const rendered = indent(renderPattern(pattern), PATTERN_INDENT);

  // Find the closing brace of the body to insert just before it. The body
  // is a Block; its last child is the close-brace, so the safe insertion
  // point is the position of the close-brace (insertText pushes it down).
  const closeBracePos = body.getEnd() - 1; // `}`
  // If the body has at least one statement, prefix with a blank line so
  // every pattern is visually separated. For an empty setup callback,
  // skip the leading newline so the first statement isn't preceded by a
  // gratuitous blank line.
  const needsLeadingBlank = body.isKind(SyntaxKind.Block) && body.getStatements().length > 0;
  const text = needsLeadingBlank ? `\n${rendered}\n` : `${rendered}\n`;
  sourceFile.insertText(closeBracePos, text);
}

// =============================================================================
// Replace
// =============================================================================

/**
 * Find the call matching `id` and replace the entire CallExpression text
 * with the rendered version of `pattern`. The replacement is reindented
 * to match the original call's column so existing helpers/comments
 * around it stay aligned. Throws when no call matches — callers must
 * handle that case explicitly.
 */
export function replacePattern(
  sourceFile: SourceFile,
  id: PatternId,
  pattern: FeaturePattern,
): void {
  const call = findCallForId(sourceFile, id);
  if (!call) {
    throw new Error(`replacePattern: no call found for ${describeId(id)}`);
  }

  // Whole call-statement spans from the CallExpression's start through
  // its enclosing ExpressionStatement (which carries the trailing `;`).
  const enclosingStatement = call.getFirstAncestorByKind(SyntaxKind.ExpressionStatement);
  const startNode = enclosingStatement ?? call;

  const startPos = startNode.getStart();
  const endPos = startNode.getEnd();

  // Detect column of the original call's first non-whitespace character;
  // the rendered pattern starts at column 0 and gets indented to match.
  const startLineCol = sourceFile.getLineAndColumnAtPos(startPos);
  const originalIndent = " ".repeat(Math.max(0, startLineCol.column - 1));
  const rendered = indent(renderPattern(pattern), originalIndent).trimStart();

  sourceFile.replaceText([startPos, endPos], rendered);
}

// =============================================================================
// Remove
// =============================================================================

/**
 * Find the call matching `id` and remove it together with its trailing
 * newline. Comments belonging to the pattern are unaffected only when
 * they live BEFORE the call as line-leading trivia — those leading
 * comments are kept (they may belong to surrounding code, the patcher
 * can't disambiguate without semantic markers). A `//` comment behind the
 * call is removed with it; other code on the line stays.
 */
export function removePattern(sourceFile: SourceFile, id: PatternId): void {
  const call = findCallForId(sourceFile, id);
  if (!call) {
    throw new Error(`removePattern: no call found for ${describeId(id)}`);
  }
  const enclosingStatement = call.getFirstAncestorByKind(SyntaxKind.ExpressionStatement);
  const target = enclosingStatement ?? call;

  // Erase from the start of the line containing the statement (so leading
  // indentation goes with it) through the trailing newline, including the
  // *leading* blank line that addPattern emits — keeps blank-line counts
  // stable under add → remove cycles. We don't touch leading comments.
  const startPos = lineStart(sourceFile, target.getStart());
  const endPos = lineEnd(sourceFile, target.getEnd());

  const text = sourceFile.getFullText();
  const sharesLine =
    text.slice(startPos, target.getStart()).trim() !== "" ||
    !isBlankOrComment(text.slice(target.getEnd(), endPos));
  if (sharesLine) {
    const gapLength = text.slice(target.getEnd(), endPos).search(/[^ \t]|$/);
    sourceFile.replaceText([target.getStart(), target.getEnd() + gapLength], "");
    return;
  }

  // Collapse a preceding blank line if there is one (avoids a double
  // blank line between the now-adjacent statements).
  const collapseStart = collapsePrecedingBlankLine(sourceFile, startPos);
  sourceFile.replaceText([collapseStart, endPos + 1], "");
}

function collapsePrecedingBlankLine(sourceFile: SourceFile, startPos: number): number {
  // If the line preceding `startPos` is empty (only whitespace), include
  // it in the deletion range so add → remove leaves a clean file.
  const text = sourceFile.getFullText();
  if (startPos < 2) return startPos;
  const i = startPos - 1; // \n at end of previous line
  if (text[i] !== "\n") return startPos;
  let j = i - 1;
  while (j >= 0 && (text[j] === " " || text[j] === "\t")) j--;
  if (j < 0 || text[j] === "\n") {
    // Found an empty (whitespace-only) preceding line — include its
    // newline in the deletion span.
    return j + 1;
  }
  return startPos;
}
