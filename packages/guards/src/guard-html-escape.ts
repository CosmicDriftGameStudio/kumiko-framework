#!/usr/bin/env bun
/**
 * Guard: HTML-building template literals must escape every interpolation.
 *
 * XSS protection in this codebase is a callsite convention
 * (escapeHtml/escapeHtmlAttr from kumiko-renderer/headless) — this guard makes the
 * convention enforceable. A template literal counts as HTML-building when
 * its static text contains a known HTML/MJML/SVG tag. Every interpolation
 * inside it must then be recognizably safe:
 *
 *   - Call to escapeHtml / escapeHtmlAttr / escapeXml / raw
 *   - html`...` tagged template (the tag escapes itself)
 *   - Name ends in `Html` (convention: pre-rendered, already-escaped HTML)
 *   - UPPER_SNAKE constant (compile-time authored: CSS blocks, data URIs)
 *   - String-literal type or literal union (as-const copy tables, enums)
 *   - number/boolean type
 *   - Local variable whose initializer is itself safe; local function
 *     (its template literals are scanned independently)
 *   - `.join(...)` call (the joined fragments are their own template literals)
 *   - Ternary / ?? / || / && with uniformly safe branches
 *
 * Anything else — parameters, imports, property access on foreign data — is
 * a violation: potential stored/reflected XSS.
 *
 * Deliberate per-line exception: `// html-ok: <reason>` on the interpolation
 * line or the line above (e.g. error-message texts that only contain tag
 * snippets as text).
 *
 * Usage:
 *   bun guards/guard-html-escape.ts
 */

import * as path from "node:path";
import {
  type ArrowFunction,
  type BinaryExpression,
  type CallExpression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  Node,
  type SourceFile,
  SyntaxKind,
  type TemplateExpression,
  type Type,
} from "ts-morph";
import { ALL_REPO_KINDS, type AstGuard, runStandalone, type ScanSpec } from "./_lib/guard-kit";

const ROOT = process.cwd();

const SCAN: ScanSpec = {
  kinds: ALL_REPO_KINDS,
  scope: "source",
  extensions: ["ts", "tsx"],
  frameworkWithin: ["packages/*/src/**"],
};

// tools/docgen: MDX/markdown codegen from its own sources, no runtime HTML.
const EXCLUDE =
  /(__tests__|__mocks__|\.test\.tsx?$|\.integration\.tsx?$|\.d\.ts$|\/escape\.ts$|\/html-template\.ts$|\/tools\/docgen\/)/;

// Only real HTML/MJML/SVG tags count — `<repo>` placeholders in CLI text or
// generics in strings should not fire.
const HTML_TAG =
  /<\/?(!doctype|html|head|body|title|meta|link|style|script|noscript|div|span|p|a|ul|ol|li|dl|dt|dd|table|thead|tbody|tfoot|tr|td|th|h[1-6]|br|hr|img|svg|path|rect|circle|text|g|strong|em|b|i|u|s|small|sub|sup|button|form|input|label|select|option|textarea|fieldset|legend|section|article|header|footer|nav|main|aside|figure|figcaption|blockquote|pre|code|iframe|video|audio|source|picture|details|summary|dialog|mj-[a-z-]+)[\s>/]/i;

// Guard boundary (deliberate, not a code fix): matches only the bare
// method/tag name, not the callee root — an arbitrary `obj.raw()`/
// `obj.escapeXml()` or a locally defined `raw()` without real escaping
// passes the gate. Likewise the guard does not distinguish text from
// attribute context: `escapeHtml()` in an attribute value
// (`href="${escapeHtml(url)}"`) counts as safe even though only
// `escapeHtmlAttr()` covers quote/attribute breakout.
const SAFE_CALL_NAMES = new Set(["escapeHtml", "escapeHtmlAttr", "escapeXml", "raw"]);

const SAFE_TEMPLATE_TAGS = new Set(["html", "raw"]);

const UPPER_SNAKE = /^[A-Z][A-Z0-9_]*$/;

const MAX_RESOLVE_DEPTH = 6;

function templateStaticText(tpl: Node): string {
  if (tpl.isKind(SyntaxKind.NoSubstitutionTemplateLiteral)) {
    return tpl.getLiteralText();
  }
  const t = tpl.asKindOrThrow(SyntaxKind.TemplateExpression);
  return [
    t.getHead().getLiteralText(),
    ...t.getTemplateSpans().map((s) => s.getLiteral().getLiteralText()),
  ].join("\n");
}

function isCompileTimeKnownType(type: Type): boolean {
  const isKnownScalar =
    type.isNumber() ||
    type.isBoolean() ||
    type.isBooleanLiteral() ||
    type.isNumberLiteral() ||
    type.isStringLiteral() ||
    type.isEnumLiteral() ||
    type.isUndefined() ||
    type.isNull();
  if (isKnownScalar) return true;
  return type.isUnion() && type.getUnionTypes().every(isCompileTimeKnownType);
}

function endsWithHtmlConvention(expr: Node): boolean {
  if (expr.isKind(SyntaxKind.Identifier)) return /Html$/.test(expr.getText());
  if (expr.isKind(SyntaxKind.PropertyAccessExpression)) {
    return /Html$/.test(expr.getNameNode().getText());
  }
  return false;
}

// Import declarations live in the same file AST-wise — but they don't count
// as local (the value comes from outside).
const IMPORT_DECL_KINDS = new Set<SyntaxKind>([
  SyntaxKind.ImportSpecifier,
  SyntaxKind.ImportClause,
  SyntaxKind.NamespaceImport,
  SyntaxKind.ImportEqualsDeclaration,
]);

function localDeclarations(ident: Identifier, sf: SourceFile): Node[] {
  const decls = ident.getSymbol()?.getDeclarations() ?? [];
  if (decls.length === 0) return [];
  const allLocal = decls.every(
    (d) =>
      d.getSourceFile() === sf &&
      !IMPORT_DECL_KINDS.has(d.getKind()) &&
      !d.isKind(SyntaxKind.Parameter),
  );
  return allLocal ? decls : [];
}

function isFunctionValue(node: Node | undefined): node is ArrowFunction | FunctionExpression {
  return Node.isArrowFunction(node) || Node.isFunctionExpression(node);
}

function isSafeDeclaration(declaration: Node, sf: SourceFile, depth: number): boolean {
  if (
    declaration.isKind(SyntaxKind.FunctionDeclaration) ||
    declaration.isKind(SyntaxKind.ClassDeclaration) ||
    declaration.isKind(SyntaxKind.EnumDeclaration)
  ) {
    return true;
  }
  if (!declaration.isKind(SyntaxKind.VariableDeclaration)) return false;
  const init = declaration.getInitializer();
  if (!init) return false;
  return isFunctionValue(init) || isSafeExpression(init, sf, depth + 1);
}

function isSafeLocalIdentifier(ident: Identifier, sf: SourceFile, depth: number): boolean {
  const decls = localDeclarations(ident, sf);
  return decls.length > 0 && decls.every((d) => isSafeDeclaration(d, sf, depth));
}

function isSafeTemplateTag(tag: Node): boolean {
  const name = tag.isKind(SyntaxKind.PropertyAccessExpression)
    ? tag.getNameNode().getText()
    : tag.getText();
  return SAFE_TEMPLATE_TAGS.has(name);
}

type LocalFunction = FunctionDeclaration | ArrowFunction | FunctionExpression;

function functionDeclaredBy(declaration: Node): LocalFunction | undefined {
  if (declaration.isKind(SyntaxKind.FunctionDeclaration)) return declaration;
  const init = declaration.asKind(SyntaxKind.VariableDeclaration)?.getInitializer();
  return isFunctionValue(init) ? init : undefined;
}

// `undefined` unless every declaration of the callee is a local function.
function localFunctionsOf(callee: Node, sf: SourceFile): LocalFunction[] | undefined {
  if (!callee.isKind(SyntaxKind.Identifier)) return undefined;
  const decls = localDeclarations(callee, sf);
  const fns = decls.map(functionDeclaredBy).filter((fn) => fn !== undefined);
  return decls.length > 0 && fns.length === decls.length ? fns : undefined;
}

function returnExpressionsOf(fn: LocalFunction): Node[] | undefined {
  const body = fn.getBody();
  if (!body) return undefined;
  if (!Node.isBlock(body)) return [body];
  return (
    body
      .getDescendantsOfKind(SyntaxKind.ReturnStatement)
      // Returns of nested functions belong to those, not to `fn`.
      .filter((ret) => ret.getFirstAncestor((a) => Node.isFunctionLikeDeclaration(a)) === fn)
      .flatMap((ret) => ret.getExpression() ?? [])
  );
}

// A call to a directly named local function is trusted only when everything
// it returns is itself safe — `function render(x) { return x; }` is not.
// Methods on classes/objects/namespaces (`Templates.render(...)`) are never
// trusted by their root alone.
function isSafeLocalCall(callee: Node, sf: SourceFile, depth: number): boolean {
  const fns = localFunctionsOf(callee, sf);
  if (!fns) return false;
  return fns.every((fn) => {
    const returns = returnExpressionsOf(fn);
    return returns?.every((r) => isSafeExpression(r, sf, depth + 1)) === true;
  });
}

const LITERAL_KINDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.StringLiteral,
  SyntaxKind.NumericLiteral,
  SyntaxKind.TrueKeyword,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NoSubstitutionTemplateLiteral,
]);

// `??`, `||`, `&&`: the result is one of the operands.
const OPERAND_PICKING_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.QuestionQuestionToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.AmpersandAmpersandToken,
]);

function areAllSafe(exprs: readonly Node[], sf: SourceFile, depth: number): boolean {
  return exprs.every((expr) => isSafeExpression(expr, sf, depth + 1));
}

// A template with an HTML tag is scanned as its own candidate (incl. its
// html-ok comments). One without is never scanned, so its interpolations
// must be safe here.
function isSafeTemplateExpression(
  expr: TemplateExpression,
  sf: SourceFile,
  depth: number,
): boolean {
  if (HTML_TAG.test(templateStaticText(expr))) return true;
  const interpolations = expr.getTemplateSpans().map((span) => span.getExpression());
  return areAllSafe(interpolations, sf, depth);
}

function isSafeBinaryExpression(expr: BinaryExpression, sf: SourceFile, depth: number): boolean {
  const op = expr.getOperatorToken().getKind();
  const operands = [expr.getLeft(), expr.getRight()];
  if (OPERAND_PICKING_OPERATORS.has(op)) return areAllSafe(operands, sf, depth);
  // String concatenation is safe when both operands are.
  if (op === SyntaxKind.PlusToken && areAllSafe(operands, sf, depth)) return true;
  // Arithmetic (`${width / 2}`) is safe as long as the result type is number.
  return isCompileTimeKnownType(expr.getType());
}

function calleeName(callee: Node): string {
  return callee.isKind(SyntaxKind.PropertyAccessExpression)
    ? callee.getNameNode().getText()
    : callee.getText();
}

function onlyResultOf(body: Node): Node | undefined {
  if (!Node.isBlock(body)) return body;
  const [first, ...rest] = body.getStatements();
  return rest.length === 0 ? first?.asKind(SyntaxKind.ReturnStatement)?.getExpression() : undefined;
}

// `.join(...)` is only safe when the joined array itself consists of
// safe fragments (e.g. arr.map(x => escapeHtml(x)).join("")) — a raw
// `stringArray.join("")` from foreign data (parameter/import) was
// previously treated as unconditionally safe, a real bypass.
function isSafeJoinOfMappedFragments(callee: Node, sf: SourceFile, depth: number): boolean {
  if (!callee.isKind(SyntaxKind.PropertyAccessExpression)) return false;
  const receiver = callee.getExpression();
  if (!receiver.isKind(SyntaxKind.CallExpression)) return false;
  if (calleeName(receiver.getExpression()) !== "map") return false;
  const mapCallback = receiver.getArguments()[0];
  if (!isFunctionValue(mapCallback)) return false;
  const result = onlyResultOf(mapCallback.getBody());
  return result !== undefined && isSafeExpression(result, sf, depth + 1);
}

function isSafeCallExpression(expr: CallExpression, sf: SourceFile, depth: number): boolean {
  const callee = expr.getExpression();
  const name = calleeName(callee);
  if (SAFE_CALL_NAMES.has(name)) return true;
  if (name === "join" && isSafeJoinOfMappedFragments(callee, sf, depth)) return true;
  if (endsWithHtmlConvention(callee)) return true;
  if (isSafeLocalCall(callee, sf, depth)) return true;
  return isCompileTimeKnownType(expr.getType());
}

function isSafeIdentifierExpression(ident: Identifier, sf: SourceFile, depth: number): boolean {
  if (UPPER_SNAKE.test(ident.getText())) return true;
  if (isSafeLocalIdentifier(ident, sf, depth)) return true;
  return isCompileTimeKnownType(ident.getType());
}

function isSafeExpression(expr: Node, sf: SourceFile, depth: number): boolean {
  if (depth > MAX_RESOLVE_DEPTH) return false;
  if (expr.isKind(SyntaxKind.ParenthesizedExpression)) {
    return isSafeExpression(expr.getExpression(), sf, depth + 1);
  }
  if (LITERAL_KINDS.has(expr.getKind())) return true;
  if (expr.isKind(SyntaxKind.TemplateExpression)) return isSafeTemplateExpression(expr, sf, depth);
  if (expr.isKind(SyntaxKind.TaggedTemplateExpression)) return isSafeTemplateTag(expr.getTag());
  if (expr.isKind(SyntaxKind.ConditionalExpression)) {
    return areAllSafe([expr.getWhenTrue(), expr.getWhenFalse()], sf, depth);
  }
  if (expr.isKind(SyntaxKind.BinaryExpression)) return isSafeBinaryExpression(expr, sf, depth);
  if (endsWithHtmlConvention(expr)) return true;
  if (expr.isKind(SyntaxKind.CallExpression)) return isSafeCallExpression(expr, sf, depth);
  if (expr.isKind(SyntaxKind.Identifier)) return isSafeIdentifierExpression(expr, sf, depth);
  if (
    expr.isKind(SyntaxKind.PropertyAccessExpression) ||
    expr.isKind(SyntaxKind.ElementAccessExpression)
  ) {
    return isCompileTimeKnownType(expr.getType());
  }
  return false;
}

// Error messages contain HTML only as text (`<div id="${rootId}"> not
// found`) — they are never rendered.
function isInsideErrorConstruction(tpl: Node): boolean {
  let cur: Node | undefined = tpl.getParent();
  while (cur && !Node.isStatement(cur)) {
    if (cur.isKind(SyntaxKind.NewExpression)) {
      const name = cur.getExpression().getText();
      if (/Error$/.test(name)) return true;
    }
    cur = cur.getParent();
  }
  return cur?.isKind(SyntaxKind.ThrowStatement) ?? false;
}

function isInsideSafeTag(tpl: Node): boolean {
  const parent = tpl.getParent();
  if (!parent?.isKind(SyntaxKind.TaggedTemplateExpression)) return false;
  return isSafeTemplateTag(parent.getTag());
}

function hasHtmlOkComment(lines: readonly string[], line: number): boolean {
  const current = lines[line - 1] ?? "";
  const previous = lines[line - 2] ?? "";
  return current.includes("html-ok:") || previous.includes("html-ok:");
}

interface UnsafeSite {
  file: string;
  line: number;
  snippet: string;
}

function isRenderedHtml(tpl: TemplateExpression): boolean {
  return (
    HTML_TAG.test(templateStaticText(tpl)) &&
    !isInsideSafeTag(tpl) &&
    !isInsideErrorConstruction(tpl)
  );
}

function scanFile(sf: SourceFile): UnsafeSite[] {
  const sites: UnsafeSite[] = [];
  let lines: string[] | undefined;
  for (const tpl of sf.getDescendantsOfKind(SyntaxKind.TemplateExpression)) {
    if (!isRenderedHtml(tpl)) continue;
    for (const span of tpl.getTemplateSpans()) {
      const expr = span.getExpression();
      if (isSafeExpression(expr, sf, 0)) continue;
      const line = expr.getStartLineNumber();
      lines ??= sf.getFullText().split("\n");
      if (hasHtmlOkComment(lines, line)) continue;
      sites.push({
        file: path.relative(ROOT, sf.getFilePath()),
        line,
        snippet: expr.getText().slice(0, 80),
      });
    }
  }
  return sites;
}

export const guard: AstGuard = {
  name: "HTML-Escape Guard",
  scan: SCAN,
  hint: "Escape interpolation in an HTML template literal: escapeHtml()/escapeHtmlAttr() from @cosmicdrift/kumiko-renderer/headless. Mark pre-rendered HTML with a `*Html` name; type static copy tables `as const`; deliberate exception with `// html-ok: <why>`.",
  run(files) {
    const violations = files
      .filter((sf) => !EXCLUDE.test(sf.getFilePath()))
      .flatMap(scanFile)
      .map(({ file, line, snippet }) => ({
        file,
        line,
        message: `unescaped interpolation in HTML template — \${${snippet}}`,
      }));
    return { violations };
  },
};

if (import.meta.main) runStandalone(guard);
