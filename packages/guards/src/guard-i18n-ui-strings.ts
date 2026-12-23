#!/usr/bin/env bun
// No hardcoded UI text in app web code: JSX text nodes and label-like
// string props must go through t("…") keys (guard-i18n-keys then checks
// that the keys are defined — this guard closes the gap before that:
// strings that never became keys, e.g. "Loading tenants…").
//
// Part of App-Mounting 2.0.

import { type CallExpression, type Node, type SourceFile, SyntaxKind } from "ts-morph";
import { propertyAssignmentsOf } from "./_lib/descendants-of-kind";
import { type AstGuard, type GuardViolation, runStandalone, type ScanSpec } from "./_lib/guard-kit";
import { hasIgnoreTag } from "./_lib/ignore-tag";

// Web/public code only — server code (handler error texts) goes through the
// error i18n pipeline and has its own guards.
//
// samples/ deliberately NOT scanned (tried and rolled back): the
// showcase/gallery pages are dev docs about the framework API itself
// ("Form.title / toolbarTitle", "children — auto from schema.navs"), not
// app UI text a real user sees. 354 hits in the trial run, almost all such
// API annotations. guard-i18n-keys covers samples/ (t() calls +
// r.translations definitions); this guard stays scoped to app repos.
//
// src/features/**/feature.ts covers feature.ts registrar calls (r.nav/r.screen
// object-literal arguments) — those sit outside JSX and were a
// blind spot. Other server code (handlers/, lib/) has its own i18n pipeline
// and is filtered out below by requiring an r.*-call ancestor.
const SCAN: ScanSpec = {
  scope: "source",
  extensions: ["ts", "tsx"],
  within: [
    "**/web/**/*.tsx",
    "public/**/*.tsx",
    "features/**/feature.ts",
    "features/**/register/**/*.ts",
  ],
  frameworkWithin: ["packages/bundled-features/src/**"],
};
const EXCLUDE = /(__tests__|\.test\.tsx?$|\.integration\.tsx?$|\.d\.ts$)/;
const IGNORE_TAG = "kumiko-lint-ignore i18n-ui-strings";

// At least two consecutive letters = human-readable text (lets "—",
// numbers, punctuation and single characters through).
const HUMAN_TEXT = /\p{L}{2,}/u;

// i18n-Key-Shape (e.g. "tenant.nav.members", "money-horse:nav.scenarioCompare"):
// alphanumeric/dash segments (camelCase allowed) joined by "." or ":", at
// least one separator — real keys have no spaces and no bare single word.
// r.nav/r.screen label props are keys, not raw text, unlike JSX props.
const I18N_KEY_SHAPE =
  /^[a-zA-Z0-9_]+(?:-[a-zA-Z0-9_]+)*(?:[:.][a-zA-Z0-9_]+(?:-[a-zA-Z0-9_]+)*)+$/;

const LABEL_PROPS = new Set([
  "label",
  "title",
  "subtitle",
  "placeholder",
  "description",
  "confirm",
  "confirmLabel",
  "emptyLabel",
  "ariaLabel",
  "aria-label",
  "startLabel",
  "endLabel",
]);

// projectionDetail screens: `header: { title, subtitle, status }` names
// columns from the query row (RecordHeaderSpec, packages/types/src/screen.ts),
// not UI text — analogous to `metrics: [...]`, which stays out of LABEL_PROPS
// for the same reason. Only exempt when directly nested under a `header:`
// property so a section/column `title` elsewhere stays flagged.
const HEADER_SPEC_PROPS = new Set(["title", "subtitle", "status"]);

const REGISTRAR_CALL = /^r\.[a-zA-Z]+$/;

const LOGICAL_OPERATORS = new Set([SyntaxKind.AmpersandAmpersandToken, SyntaxKind.BarBarToken]);

function isTernaryOrLogical(node: Node): boolean {
  if (node.isKind(SyntaxKind.ConditionalExpression)) return true;
  return (
    node.isKind(SyntaxKind.BinaryExpression) &&
    LOGICAL_OPERATORS.has(node.getOperatorToken().getKind())
  );
}

type TextPiece = { readonly text: string; readonly node: Node };

// Leaf strings a ternary/logical branch can bottom out on: a plain string, or
// a template literal's static spans (interpolated `${…}` values are skipped —
// only the literal text around them is human-authored copy, e.g. "Apply " /
// " change(s)" in `Apply ${n} change(s)`).
function textPieces(node: Node): TextPiece[] {
  if (
    node.isKind(SyntaxKind.StringLiteral) ||
    node.isKind(SyntaxKind.NoSubstitutionTemplateLiteral)
  ) {
    return [{ text: node.getLiteralText(), node }];
  }
  if (node.isKind(SyntaxKind.TemplateExpression)) {
    const pieces: TextPiece[] = [{ text: node.getHead().getLiteralText(), node }];
    for (const span of node.getTemplateSpans()) {
      pieces.push({
        text: span.getLiteral().getLiteralText(),
        node: span.getLiteral(),
      });
    }
    return pieces;
  }
  return [];
}

// Only descends through ternary/logical branches — a literal reached through
// any other expression (function call, member access, …) is out of scope, so
// e.g. `formatLabel("Save")` inside a ternary branch is not flattened into it.
function collectTernaryLogicText(node: Node): TextPiece[] {
  if (node.isKind(SyntaxKind.ConditionalExpression)) {
    return [
      ...collectTernaryLogicText(node.getWhenTrue()),
      ...collectTernaryLogicText(node.getWhenFalse()),
    ];
  }
  if (
    node.isKind(SyntaxKind.BinaryExpression) &&
    LOGICAL_OPERATORS.has(node.getOperatorToken().getKind())
  ) {
    return [
      ...collectTernaryLogicText(node.getLeft()),
      ...collectTernaryLogicText(node.getRight()),
    ];
  }
  return textPieces(node);
}

// A hop out of a helper is only taken while that helper call is
// itself an argument of the next call — a call nested deeper (inside an object
// or array, e.g. `createTextField({ label })` under `createEntity({ fields })`)
// builds a value instead of forwarding the registrar's argument. The full chain
// comes back so the line-anchored ignore tag also works above the helper.
function registrarCallChain(prop: Node): CallExpression[] | undefined {
  const chain: CallExpression[] = [];
  let call = prop.getFirstAncestorByKind(SyntaxKind.CallExpression);
  while (call !== undefined) {
    chain.push(call);
    if (REGISTRAR_CALL.test(call.getExpression().getText())) return chain;
    call = call.getParentIfKind(SyntaxKind.CallExpression);
  }
  return undefined;
}

function checkJsxTextNodes(sf: SourceFile, violations: GuardViolation[]): void {
  for (const textNode of sf.getDescendantsOfKind(SyntaxKind.JsxText)) {
    const text = textNode.getText().trim();
    if (!HUMAN_TEXT.test(text)) continue;
    if (hasIgnoreTag(textNode, IGNORE_TAG)) continue;
    violations.push({
      file: sf.getFilePath(),
      line: textNode.getStartLineNumber(),
      message: `hardcoded JSX text: "${text.slice(0, 40)}${text.length > 40 ? "…" : ""}"`,
    });
  }
}

function checkLabelAttributes(sf: SourceFile, violations: GuardViolation[]): void {
  for (const attr of sf.getDescendantsOfKind(SyntaxKind.JsxAttribute)) {
    if (!LABEL_PROPS.has(attr.getNameNode().getText())) continue;
    const init = attr.getInitializer();
    if (init === undefined || init.getKind() !== SyntaxKind.StringLiteral) continue;
    const value = init.asKindOrThrow(SyntaxKind.StringLiteral).getLiteralText();
    if (!HUMAN_TEXT.test(value)) continue;
    if (hasIgnoreTag(attr, IGNORE_TAG)) continue;
    violations.push({
      file: sf.getFilePath(),
      line: attr.getStartLineNumber(),
      message: `hardcoded label prop ${attr.getNameNode().getText()}="${value.slice(0, 40)}"`,
    });
  }
}

function checkTernaryLogicalExpressions(sf: SourceFile, violations: GuardViolation[]): void {
  // Ternary/logical JSX expressions: `{saving ? "Saving…" : "Save"}` as a
  // child, or `title={busy ? "…" : "Send"}` on a label prop — a string
  // literal reachable only via getDescendantsOfKind(JsxText/JsxAttribute)
  // above never fires here since the literal sits one level deeper,
  // inside the {…} expression.
  for (const jsxExpr of sf.getDescendantsOfKind(SyntaxKind.JsxExpression)) {
    const inner = jsxExpr.getExpression();
    if (inner === undefined || !isTernaryOrLogical(inner)) continue;
    const attr = jsxExpr.getParentIfKind(SyntaxKind.JsxAttribute);
    if (attr !== undefined && !LABEL_PROPS.has(attr.getNameNode().getText())) continue;
    const humanPieces = collectTernaryLogicText(inner).filter((piece) =>
      HUMAN_TEXT.test(piece.text),
    );
    if (humanPieces.length === 0) continue;
    if (hasIgnoreTag(jsxExpr, IGNORE_TAG)) continue;
    for (const piece of humanPieces) {
      const shown = `${piece.text.slice(0, 40)}${piece.text.length > 40 ? "…" : ""}`;
      violations.push({
        file: sf.getFilePath(),
        line: piece.node.getStartLineNumber(),
        message:
          attr !== undefined
            ? `hardcoded label prop ${attr.getNameNode().getText()} in ternary/logical expression: "${shown}"`
            : `hardcoded JSX text in ternary/logical expression: "${shown}"`,
      });
    }
  }
}

function checkRegistrarLabelProperties(sf: SourceFile, violations: GuardViolation[]): void {
  // r.nav({ label: "..." }) etc.: registrar param is conventionally
  // named "r" across framework/bundled-features/app repos (verified,
  // no exceptions found) — see the samples/ scan-boundary note above.
  for (const prop of propertyAssignmentsOf(sf)) {
    if (!LABEL_PROPS.has(prop.getName())) continue;
    if (HEADER_SPEC_PROPS.has(prop.getName())) {
      const enclosingObject = prop.getParentIfKind(SyntaxKind.ObjectLiteralExpression);
      const enclosingProp = enclosingObject?.getParentIfKind(SyntaxKind.PropertyAssignment);
      if (enclosingProp?.getName() === "header") continue;
    }
    const init = prop.getInitializer();
    if (init === undefined || init.getKind() !== SyntaxKind.StringLiteral) continue;
    const value = init.asKindOrThrow(SyntaxKind.StringLiteral).getLiteralText();
    if (!HUMAN_TEXT.test(value) || I18N_KEY_SHAPE.test(value)) continue;
    const callChain = registrarCallChain(prop);
    if (callChain === undefined) continue;
    // The agent-doc slot is LLM metadata for the
    // AI tool catalog: English by design, never rendered as UI text. The
    // slot is the options object handed to a call on the registrar
    // argument chain, so forwarding it through a `defineEntity*Handler`
    // helper is the same slot and stays exempt.
    if (
      prop.getName() === "description" &&
      prop
        .getParentIfKind(SyntaxKind.ObjectLiteralExpression)
        ?.getParentIfKind(SyntaxKind.CallExpression) !== undefined
    )
      continue;
    if (callChain.some((c) => hasIgnoreTag(c, IGNORE_TAG)) || hasIgnoreTag(prop, IGNORE_TAG))
      continue;
    violations.push({
      file: sf.getFilePath(),
      line: prop.getStartLineNumber(),
      message: `hardcoded label property ${prop.getName()}="${value.slice(0, 40)}" in r.* call — use an i18n key instead of plain text`,
    });
  }
}

export const guard: AstGuard = {
  name: "i18n-UI-Strings Guard (App-Repos)",
  ignoreTag: IGNORE_TAG,
  scan: SCAN,
  hint:
    'UI text belongs in i18n bundles + t("feature:key") — not as a literal in JSX. ' +
    `Justified exception (e.g. proper noun/brand): // ${IGNORE_TAG} <reason>`,
  run(files: readonly SourceFile[]) {
    const violations: GuardViolation[] = [];
    for (const sf of files) {
      if (EXCLUDE.test(sf.getFilePath())) continue;
      checkJsxTextNodes(sf, violations);
      checkLabelAttributes(sf, violations);
      checkTernaryLogicalExpressions(sf, violations);
      checkRegistrarLabelProperties(sf, violations);
    }
    return { violations };
  },
};

if (import.meta.main) runStandalone(guard);
