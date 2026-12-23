// Patches a subset of a handler pattern's header fields in place, via
// targeted text edits on the handler's inline object literal.

import { type ObjectLiteralExpression, type SourceFile, SyntaxKind } from "ts-morph";
import { readPropertyKey } from "./extractors/shared.ts";
import type {
  HandlerHeaderUpdate,
  QueryHandlerHeaderKey,
  StreamHandlerHeaderKey,
  WriteHandlerHeaderKey,
} from "./patch.ts";
import { describeId, findCallForId, lineEnd, lineStart } from "./patch-locate.ts";
import { renderValue } from "./render.ts";

const WRITE_HANDLER_HEADER_KEY_FLAGS: Readonly<Record<WriteHandlerHeaderKey, true>> = {
  access: true,
  description: true,
  agent: true,
  rateLimit: true,
  additionalRateLimits: true,
  unsafeSkipTransitionGuard: true,
  escapeHatch: true,
};
const QUERY_HANDLER_HEADER_KEY_FLAGS: Readonly<Record<QueryHandlerHeaderKey, true>> = {
  access: true,
  description: true,
  agent: true,
  rateLimit: true,
  additionalRateLimits: true,
  escapeHatch: true,
};
const STREAM_HANDLER_HEADER_KEY_FLAGS: Readonly<Record<StreamHandlerHeaderKey, true>> = {
  access: true,
  rateLimit: true,
  escapeHatch: true,
};

const HEADER_KEY_FLAGS_BY_HANDLER_KIND: Readonly<
  Record<"writeHandler" | "queryHandler" | "streamHandler", Readonly<Record<string, true>>>
> = {
  writeHandler: WRITE_HANDLER_HEADER_KEY_FLAGS,
  queryHandler: QUERY_HANDLER_HEADER_KEY_FLAGS,
  streamHandler: STREAM_HANDLER_HEADER_KEY_FLAGS,
};

type TextEdit = { readonly start: number; readonly end: number; readonly text: string };

// ts-morph's getProperty(name) keeps the quotes of string-literal keys, so `"description": x` would never match `description`.
function findPropertyByKey(obj: ObjectLiteralExpression, key: string) {
  return obj.getProperties().find((prop) => {
    const assign = prop.asKind(SyntaxKind.PropertyAssignment);
    if (assign) return readPropertyKey(assign) === key;
    return prop.asKind(SyntaxKind.ShorthandPropertyAssignment)?.getName() === key;
  });
}

// Replaces the value of an already-present key; undefined when the key is missing.
function buildInPlaceSetEdit(
  obj: ObjectLiteralExpression,
  key: string,
  value: unknown,
): TextEdit | undefined {
  const sourceFile = obj.getSourceFile();
  const existing = findPropertyByKey(obj, key);
  const assign = existing?.asKind(SyntaxKind.PropertyAssignment);
  if (assign) {
    const init = assign.getInitializer();
    if (init) {
      // Column of the *property*, not the initializer — the initializer's
      // further-right column would misalign a multi-line rendered value.
      const col = sourceFile.getLineAndColumnAtPos(assign.getStart()).column;
      return { start: init.getStart(), end: init.getEnd(), text: renderValue(value, col - 1) };
    }
  }
  const shorthand = existing?.asKind(SyntaxKind.ShorthandPropertyAssignment);
  if (shorthand) {
    const col = sourceFile.getLineAndColumnAtPos(shorthand.getStart()).column;
    return {
      start: shorthand.getStart(),
      end: shorthand.getEnd(),
      text: `${key}: ${renderValue(value, col - 1)}`,
    };
  }
  return undefined;
}

// All missing keys go into ONE edit: separate edits would share the same
// anchor position and depend on apply order and trailing-comma luck.
function buildAppendEdit(
  obj: ObjectLiteralExpression,
  entries: readonly (readonly [string, unknown])[],
): TextEdit {
  const sourceFile = obj.getSourceFile();
  const last = obj.getProperties().at(-1);
  const fullText = sourceFile.getFullText();
  const renderInline = () =>
    entries.map(([key, value]) => `${key}: ${renderValue(value, 0)}`).join(", ");

  if (!last) {
    // Empty literal — insert right after the opening brace.
    const openBrace = obj.getFirstChildByKindOrThrow(SyntaxKind.OpenBraceToken);
    return { start: openBrace.getEnd(), end: openBrace.getEnd(), text: ` ${renderInline()} ` };
  }

  const valueEnd = last.getEnd();
  const hasComma = fullText[valueEnd] === ",";
  const contentStart = hasComma ? valueEnd + 1 : valueEnd;
  if (!obj.getText().includes("\n")) {
    const text = `${hasComma ? "" : ","} ${renderInline()}`;
    return { start: contentStart, end: contentStart, text };
  }

  const col = sourceFile.getLineAndColumnAtPos(last.getStart()).column;
  const indentStr = " ".repeat(col - 1);
  const lineEndPos = lineEnd(sourceFile, contentStart);
  // Rest of the line after the value/comma — normally empty, or a trailing comment.
  const restOfLine = fullText.slice(contentStart, lineEndPos);
  if (!isBlankOrComment(restOfLine)) {
    // Last property shares its line with other content (e.g. `});`) —
    // appending here would land after it. Narrower than replace; bail.
    throw new Error(
      "updatePattern: cannot append a header field — the handler literal's last property shares a line with other code; use replace",
    );
  }
  const appended = entries
    .map(([key, value]) => `\n${indentStr}${key}: ${renderValue(value, col - 1)},`)
    .join("");
  // Reconstruct the comma here (not inserted after the value) so it lands
  // right after the value, never inside a trailing `//` comment.
  return { start: valueEnd, end: lineEndPos, text: `,${restOfLine}${appended}` };
}

function isBlankOrComment(restOfLine: string): boolean {
  const content = restOfLine.trim();
  return content.length === 0 || content.startsWith("//");
}

// Inline delete: property shares its line with other content — remove only
// the property plus its trailing comma+space, or (last on the line, no
// trailing comma) the preceding comma+space.
function buildInlineUnsetEdit(
  text: string,
  propStart: number,
  afterPos: number,
  hasTrailingComma: boolean,
): TextEdit {
  let start = propStart;
  let end = afterPos;
  if (hasTrailingComma && text[end] === " ") end++;
  if (!hasTrailingComma) {
    let precedingStart = propStart;
    while (precedingStart > 0 && text[precedingStart - 1] === " ") precedingStart--;
    if (text[precedingStart - 1] === ",") start = precedingStart - 1;
  }
  return { start, end, text: "" };
}

function buildUnsetEdit(obj: ObjectLiteralExpression, key: string): TextEdit | undefined {
  const prop = findPropertyByKey(obj, key);
  if (!prop) return undefined; // no-op: nothing to remove, unset is idempotent
  const sourceFile = obj.getSourceFile();
  const text = sourceFile.getFullText();

  const propStart = prop.getStart();
  const lineStartPos = lineStart(sourceFile, propStart);
  const beforeOnLine = text.slice(lineStartPos, propStart);

  let afterPos = prop.getEnd();
  const hasTrailingComma = text[afterPos] === ",";
  if (hasTrailingComma) afterPos++;
  let probe = afterPos;
  while (probe < text.length && (text[probe] === " " || text[probe] === "\t")) probe++;
  const restOfLine = text.slice(probe, lineEnd(sourceFile, probe));

  // Whole-line delete only when the property is alone on its line — else
  // this would eat sibling properties or the enclosing call's `});`.
  if (beforeOnLine.trim().length === 0 && isBlankOrComment(restOfLine)) {
    const end = Math.min(lineEnd(sourceFile, afterPos) + 1, text.length);
    return { start: lineStartPos, end, text: "" };
  }
  return buildInlineUnsetEdit(text, propStart, afterPos, hasTrailingComma);
}

function resolveUpdatableHandlerLiteral(
  sourceFile: SourceFile,
  change: HandlerHeaderUpdate,
): ObjectLiteralExpression {
  const call = findCallForId(sourceFile, change.id);
  if (!call) {
    throw new Error(`updatePattern: no call found for ${describeId(change.id)}`);
  }

  const args = call.getArguments();
  if (args.length !== 1) {
    throw new Error(
      `updatePattern: ${describeId(change.id)} uses the positional call form; update requires the object form; use replace`,
    );
  }
  const obj = args[0]?.asKind(SyntaxKind.ObjectLiteralExpression);
  if (!obj) {
    throw new Error(
      `updatePattern: ${describeId(change.id)} is not an inline object literal; use replace`,
    );
  }

  if (obj.getProperties().some((prop) => prop.isKind(SyntaxKind.SpreadAssignment))) {
    throw new Error(
      "updatePattern: cannot update a handler literal containing a spread; use replace",
    );
  }
  return obj;
}

function assertHeaderKeys(
  change: HandlerHeaderUpdate,
  setKeys: ReadonlySet<string>,
  unsetKeys: ReadonlySet<string>,
): void {
  const headerFlags = HEADER_KEY_FLAGS_BY_HANDLER_KIND[change.id.kind];
  const assertHeaderField = (key: string) => {
    if (!Object.hasOwn(headerFlags, key)) {
      throw new Error(`updatePattern: "${key}" is not a header field of ${change.id.kind}`);
    }
  };
  for (const key of setKeys) assertHeaderField(key);
  for (const key of unsetKeys) {
    assertHeaderField(key);
    if (key === "access") {
      throw new Error("updatePattern: access is required and cannot be unset");
    }
    if (setKeys.has(key)) {
      throw new Error(`updatePattern: "${key}" is in both set and unset`);
    }
  }
}

/**
 * Apply a `HandlerHeaderUpdate` to the header fields named in `set`/`unset`
 * only, via targeted text edits — `schemaSource`, `handlerBody`, comments,
 * and every unnamed field stay byte-identical (narrower than replacePattern).
 */
export function updatePattern(sourceFile: SourceFile, change: HandlerHeaderUpdate): void {
  const obj = resolveUpdatableHandlerLiteral(sourceFile, change);

  const setEntries: [string, unknown][] = Object.entries(change.set).filter(
    ([, v]) => v !== undefined,
  );
  // Dedupe: two identical `unset` entries would otherwise produce two
  // overlapping deletes, the second eating text past the first's shrink.
  // Widened to `string`: this is a runtime boundary, re-check even though the
  // static type already excludes "access" from `unset`.
  const unsetKeys = new Set<string>(change.unset ?? []);
  assertHeaderKeys(change, new Set(setEntries.map(([key]) => key)), unsetKeys);

  const originalText = sourceFile.getFullText();
  try {
    // Unsets run first and the set edits are built against the re-parsed
    // result: an append anchor and an inline unset can otherwise share the
    // same comma and overlap.
    applyEditsDescending(
      sourceFile,
      [...unsetKeys]
        .map((key) => buildUnsetEdit(obj, key))
        .filter((edit): edit is TextEdit => edit !== undefined),
    );
    const settable = unsetKeys.size > 0 ? resolveUpdatableHandlerLiteral(sourceFile, change) : obj;

    const inPlaceEdits: TextEdit[] = [];
    const missingEntries: (readonly [string, unknown])[] = [];
    for (const [key, value] of setEntries) {
      const edit = buildInPlaceSetEdit(settable, key, value);
      if (edit) inPlaceEdits.push(edit);
      else missingEntries.push([key, value]);
    }
    applyEditsDescending(sourceFile, [
      ...inPlaceEdits,
      ...(missingEntries.length > 0 ? [buildAppendEdit(settable, missingEntries)] : []),
    ]);
  } catch (error) {
    sourceFile.replaceWithText(originalText);
    throw error;
  }
}

// Apply from the highest offset down so an earlier edit's positions,
// captured against the pre-edit text, stay valid.
function applyEditsDescending(sourceFile: SourceFile, edits: readonly TextEdit[]): void {
  const sorted = edits.slice().sort((a, b) => b.start - a.start);
  if (sorted.some((edit, i) => edit.end > (sorted[i - 1]?.start ?? Number.POSITIVE_INFINITY))) {
    throw new Error("updatePattern: internal error, text edits overlap");
  }
  for (const edit of sorted) sourceFile.replaceText([edit.start, edit.end], edit.text);
}
