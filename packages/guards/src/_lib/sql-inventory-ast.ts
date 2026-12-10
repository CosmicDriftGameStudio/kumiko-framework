/**
 * Syntactic half of the raw-SQL inventory: finds every way to reach a raw runner
 * (`.unsafe` in any form, `asRawClient` in any form) and blanks comments so the
 * remaining line patterns only see code. A regex per line cannot tell
 * a block comment in front of a call from a comment-only line, or `raw["unsafe"]` from a string.
 */
import { ts } from "ts-morph";

export type SqlEscapeKind = "unsafe" | "asRawClient";

export type SqlEscapeSite = {
  readonly kind: SqlEscapeKind;
  /** 1-based line of the offending name token. */
  readonly line: number;
};

export type SqlSourceAnalysis = {
  /** Source lines with comments replaced by spaces (line count and columns preserved). */
  readonly codeLines: readonly string[];
  readonly escapes: readonly SqlEscapeSite[];
};

const UNSAFE = "unsafe";
const AS_RAW_CLIENT = "asRawClient";

function isStringKey(node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

function isNamed(node: ts.Node | undefined, name: string): boolean {
  if (node === undefined) return false;
  if (ts.isIdentifier(node)) return node.text === name;
  return isStringKey(node) && node.text === name;
}

function isAssignmentTarget(node: ts.Node): boolean {
  const parent = node.parent;
  if (ts.isBinaryExpression(parent)) {
    return parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  }
  // `[{ unsafe }] = rows` and `({ a: { unsafe } } = x)`: the literal is nested in a pattern.
  if (ts.isArrayLiteralExpression(parent)) return isAssignmentTarget(parent);
  if (ts.isPropertyAssignment(parent)) return isAssignmentTarget(parent.parent);
  if (ts.isParenthesizedExpression(parent)) return isAssignmentTarget(parent);
  return false;
}

type EscapeName = { kind: SqlEscapeKind; at: ts.Node };

function escapeOfKey(
  key: ts.Node | undefined,
  kinds: readonly SqlEscapeKind[],
): EscapeName | undefined {
  for (const kind of kinds) {
    if (key !== undefined && isNamed(key, kind)) return { kind, at: key };
  }
  return undefined;
}

function escapeOfPropertyAccess(node: ts.PropertyAccessExpression): EscapeName | undefined {
  return escapeOfKey(node.name, [UNSAFE, AS_RAW_CLIENT]);
}

function escapeOfElementAccess(node: ts.ElementAccessExpression): EscapeName | undefined {
  return escapeOfKey(node.argumentExpression, [UNSAFE, AS_RAW_CLIENT]);
}

// `const { unsafe } = raw` and `const { unsafe: run } = raw`: the source key is the name.
function escapeOfBindingElement(node: ts.BindingElement): EscapeName | undefined {
  return escapeOfKey(node.propertyName ?? node.name, [UNSAFE]);
}

// `({ unsafe } = raw)` and `({ unsafe: run } = raw)`; as a plain object literal it is no access.
function escapeOfAssignmentTarget(
  node: ts.ShorthandPropertyAssignment | ts.PropertyAssignment,
): EscapeName | undefined {
  const found = escapeOfKey(node.name, [UNSAFE]);
  return found !== undefined && isAssignmentTarget(node.parent) ? found : undefined;
}

// A key that merely spells the name (`{ asRawClient: 0 }`, `type T = { asRawClient: number }`).
function isPropertyKey(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent)) &&
    parent.name === node
  );
}

// `import { asRawClient }` and `export { asRawClient }` move the name without using it.
function isPlainSpecifierName(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) &&
    parent.propertyName === undefined
  );
}

function escapeOfIdentifier(node: ts.Identifier): EscapeName | undefined {
  if (node.text !== AS_RAW_CLIENT) return undefined;
  if (isPlainSpecifierName(node) || isPropertyKey(node)) return undefined;
  // `x.asRawClient` is reported once, at the property access.
  if (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) return undefined;
  return { kind: "asRawClient", at: node };
}

// `typeof raw.unsafe === "function"` asks whether the runner exists; the value never leaves the check.
function isTypeofOperand(node: ts.Node): boolean {
  const parent = node.parent;
  if (ts.isParenthesizedExpression(parent)) return isTypeofOperand(parent);
  return ts.isTypeOfExpression(parent);
}

/** The token that names the escape hatch at this node, if the node reaches one. */
function escapeNameOf(node: ts.Node): EscapeName | undefined {
  if (ts.isPropertyAccessExpression(node)) {
    return isTypeofOperand(node) ? undefined : escapeOfPropertyAccess(node);
  }
  if (ts.isElementAccessExpression(node)) {
    return isTypeofOperand(node) ? undefined : escapeOfElementAccess(node);
  }
  if (ts.isBindingElement(node)) return escapeOfBindingElement(node);
  if (ts.isShorthandPropertyAssignment(node) || ts.isPropertyAssignment(node)) {
    return escapeOfAssignmentTarget(node);
  }
  if (ts.isIdentifier(node)) return escapeOfIdentifier(node);
  return undefined;
}

function collectCommentRanges(sf: ts.SourceFile, text: string): ts.CommentRange[] {
  const seen = new Set<number>();
  const ranges: ts.CommentRange[] = [];
  const add = (found: ts.CommentRange[] | undefined) => {
    for (const range of found ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      ranges.push(range);
    }
  };
  const visit = (node: ts.Node) => {
    // JSX text is not trivia: `//` in it is prose, and it cannot hide code.
    if (node.kind === ts.SyntaxKind.JsxText) return;
    add(ts.getLeadingCommentRanges(text, node.pos));
    add(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(sf)) visit(child);
  };
  visit(sf);
  return ranges;
}

function blankComments(text: string, ranges: readonly ts.CommentRange[]): string {
  if (ranges.length === 0) return text;
  const chars = text.split("");
  for (const { pos, end } of ranges) {
    for (let i = pos; i < end; i++) {
      if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
    }
  }
  return chars.join("");
}

export function analyzeSqlSource(relPath: string, text: string): SqlSourceAnalysis {
  const sf = ts.createSourceFile(
    relPath,
    text,
    ts.ScriptTarget.Latest,
    true,
    relPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const escapes: SqlEscapeSite[] = [];
  const visit = (node: ts.Node) => {
    const found = escapeNameOf(node);
    if (found !== undefined) {
      const line = sf.getLineAndCharacterOfPosition(found.at.getStart(sf)).line + 1;
      escapes.push({ kind: found.kind, line });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  const code = blankComments(text, collectCommentRanges(sf, text));
  return { codeLines: code.split("\n"), escapes };
}
