#!/usr/bin/env bun
// Usability mistakes in screen definitions that are statically decidable and
// otherwise come back screen by screen: a relatedList section whose rows
// lead nowhere, a row action labelled "edit" that does something else. Opt-in per app repo via _app-test.yml.

import { type ObjectLiteralExpression, type SourceFile, SyntaxKind } from "ts-morph";
import { callExpressionsOf, variableDeclarationsOf } from "./_lib/descendants-of-kind";
import { type AstGuard, type GuardViolation, runStandalone, type ScanSpec } from "./_lib/guard-kit";
import { hasIgnoreTag } from "./_lib/ignore-tag";

const SCAN: ScanSpec = {
  scope: "source",
  extensions: ["ts"],
  frameworkWithin: ["packages/*/src/**"],
};
const EXCLUDE = /(__tests__|\.test\.tsx?$|\.integration\.tsx?$|\.d\.ts$)/;
const IGNORE_TAG = "kumiko-lint-ignore screen-conventions";

const SCREEN_TYPE_SUFFIX = "ScreenDefinition";

// Anchor: only object literals that are unambiguously a screen definition —
// either a `const x: XScreenDefinition = {...}` (the house convention, see
// solon's screens.ts) or an inline literal passed straight to `r.screen(...)`.
// Everything else (unrelated object literals with a coincidental `kind`/
// `metrics` property) is deliberately left unchecked — a missed spot beats a
// false positive here.
function findScreenObjectLiterals(sf: SourceFile): ObjectLiteralExpression[] {
  const declared = variableDeclarationsOf(sf)
    .filter((decl) => decl.getTypeNode()?.getText().endsWith(SCREEN_TYPE_SUFFIX))
    .map((decl) => decl.getInitializer());
  const registered = callExpressionsOf(sf)
    .filter(
      (call) =>
        call.getExpression().asKind(SyntaxKind.PropertyAccessExpression)?.getName() === "screen",
    )
    .map((call) => call.getArguments()[0]);
  return [...declared, ...registered].flatMap(
    (node) => node?.asKind(SyntaxKind.ObjectLiteralExpression) ?? [],
  );
}

function initializerOf(obj: ObjectLiteralExpression, name: string) {
  return obj.getProperty(name)?.asKind(SyntaxKind.PropertyAssignment)?.getInitializer();
}

function stringLiteralValue(obj: ObjectLiteralExpression, name: string): string | undefined {
  return initializerOf(obj, name)?.asKind(SyntaxKind.StringLiteral)?.getLiteralValue();
}

function hasDeclaredProperty(obj: ObjectLiteralExpression, name: string): boolean {
  const init = initializerOf(obj, name);
  return init !== undefined && init.getKind() !== SyntaxKind.UndefinedKeyword;
}

function isDeadEndRelatedList(obj: ObjectLiteralExpression): boolean {
  if (stringLiteralValue(obj, "kind") !== "relatedList") return false;
  if (initializerOf(obj, "readOnly")?.getKind() === SyntaxKind.TrueKeyword) return false;
  return !hasDeclaredProperty(obj, "rowClick") && !hasDeclaredProperty(obj, "rowActions");
}

// R2: a relatedList section with neither rowClick, rowActions nor readOnly renders a
// list nobody can act on.
function relatedListViolations(root: ObjectLiteralExpression, sf: SourceFile): GuardViolation[] {
  return root
    .getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)
    .filter((obj) => isDeadEndRelatedList(obj) && !hasIgnoreTag(obj, IGNORE_TAG))
    .map((obj) => ({
      file: sf.getFilePath(),
      line: obj.getStartLineNumber(),
      message: "relatedList section without `rowClick`/`rowActions` — the row leads nowhere.",
    }));
}

// R3: a rowAction whose id isn't "edit" but whose label resolves to an
// ".action.edit" i18n key promises "Bearbeiten" while doing something else.
function rowActionViolations(root: ObjectLiteralExpression, sf: SourceFile): GuardViolation[] {
  return root
    .getDescendantsOfKind(SyntaxKind.PropertyAssignment)
    .filter((prop) => prop.getName() === "rowActions" || prop.getName() === "actions")
    .flatMap(
      (prop) =>
        prop.getInitializer()?.asKind(SyntaxKind.ArrayLiteralExpression)?.getElements() ?? [],
    )
    .flatMap((el) => {
      const action = el.asKind(SyntaxKind.ObjectLiteralExpression);
      if (!action) return [];
      const id = stringLiteralValue(action, "id");
      const label = stringLiteralValue(action, "label");
      const soundsLikeEdit = id !== undefined && id !== "edit" && label?.endsWith(".action.edit");
      if (!soundsLikeEdit || hasIgnoreTag(action, IGNORE_TAG)) return [];
      return [
        {
          file: sf.getFilePath(),
          line: action.getStartLineNumber(),
          message: `rowAction "${id}" has label "${label}" (sounds like edit), but id is not "edit" — label/action mismatch.`,
        },
      ];
    });
}

export const guard: AstGuard = {
  name: "Screen-Conventions Guard",
  ignoreTag: IGNORE_TAG,
  scan: SCAN,
  hint:
    "relatedList sections need `rowClick`, `rowActions` or `readOnly: true`; a rowAction label " +
    'must not end in ".action.edit" ' +
    'when the `id` is not "edit". ' +
    `Justified exception: // ${IGNORE_TAG} <reason>`,
  run(files: readonly SourceFile[]) {
    const violations = files
      .filter((sf) => !EXCLUDE.test(sf.getFilePath()))
      .flatMap((sf) =>
        findScreenObjectLiterals(sf).flatMap((root) => [
          ...relatedListViolations(root, sf),
          ...rowActionViolations(root, sf),
        ]),
      );
    return { violations };
  },
};

if (import.meta.main) runStandalone(guard);
