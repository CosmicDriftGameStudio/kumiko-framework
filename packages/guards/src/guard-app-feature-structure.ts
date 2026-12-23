#!/usr/bin/env bun
// App features follow the bundled-features convention (reference: tenant/):
// feature.ts = registration only, screens under web/, handlers under handlers/.
// A feature file's runtime follows from its path (web/** is client, the rest is server or
// isomorphic), so a runtime-client marker is never needed: outside web/ it hides client code
// in the server tree, inside web/ it is redundant. In the framework repo the sample apps and
// recipes are checked too (samples/recipes/<r>/src/ = one feature folder). This guard flags the four most expensive deviations:
//   1. web.tsx/web.ts monolith or JSX screens directly at the feature root
//   2. feature.ts as a logic dump (> MAX_FEATURE_TS_LINES lines)
//   3. r.screen({ type: "custom" }) without an allowlist tag — declarative
//      screen types (entityList/dashboard/data-table) are the default
//      (the custom-screen galleries under samples are exempt).
//   4. a runtime-client marker instead of the web/ path.
// The handler file convention (handlers/<topic>.write.ts|.query.ts) is enforced by guard-handler-definitions.ts.

import * as path from "node:path";
import { type SourceFile, SyntaxKind } from "ts-morph";
import { propertyAssignmentsOf } from "./_lib/descendants-of-kind";
import { type AstGuard, type GuardViolation, runStandalone, type ScanSpec } from "./_lib/guard-kit";
import { hasIgnoreTag } from "./_lib/ignore-tag";
import { directiveInHead } from "./runtime-isolation-classify";

const SCAN: ScanSpec = {
  scope: "source",
  extensions: ["ts", "tsx"],
  within: ["features/**"],
  frameworkWithin: [
    "packages/bundled-features/src/**",
    "samples/apps/*/src/features/**",
    "samples/recipes/*/src/**",
  ],
};
const EXCLUDE = /(__tests__|\.test\.tsx?$|\.integration\.tsx?$|\.d\.ts$)/;
const IGNORE_TAG = "kumiko-lint-ignore app-feature-structure";

const MAX_FEATURE_TS_LINES = 300;

// src/features/<name>/<file>, packages/bundled-features/src/<name>/<file> or
// samples/recipes/<recipe>/src/<file> (a recipe's src/ is one feature folder)
// — exactly one level below the feature folder.
function isFeatureRootFile(filePath: string): boolean {
  const m = filePath.match(
    /(?:(?:src\/features|packages\/bundled-features\/src)\/[^/]+|samples\/recipes\/[^/]+\/src)\/[^/]+$/,
  );
  return m !== null;
}

function isIgnoredFile(sf: SourceFile): boolean {
  return hasIgnoreTag(sf.getChildren()[0] ?? sf, IGNORE_TAG);
}

// 1a. web.ts(x) monolith at the feature root
function checkWebMonolith(sf: SourceFile, base: string, violations: GuardViolation[]): void {
  const filePath = sf.getFilePath();
  if (isFeatureRootFile(filePath) && (base === "web.tsx" || base === "web.ts")) {
    if (!isIgnoredFile(sf)) {
      violations.push({
        file: filePath,
        line: 1,
        message:
          "web monolith at feature root — screens/client def belong under web/ (index.ts + one file per screen)",
      });
    }
  }
}

// 1b. JSX directly at the feature root (screens belong under web/)
function checkRootJsx(sf: SourceFile, base: string, violations: GuardViolation[]): void {
  const filePath = sf.getFilePath();
  if (
    isFeatureRootFile(filePath) &&
    filePath.endsWith(".tsx") &&
    base !== "web.tsx" &&
    sf.getDescendantsOfKind(SyntaxKind.JsxElement).length +
      sf.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement).length >
      0 &&
    !isIgnoredFile(sf)
  ) {
    violations.push({
      file: filePath,
      line: 1,
      message: "JSX component at feature root — move it under web/",
    });
  }
}

// 2. feature.ts as a logic dump
function checkFeatureTsSize(sf: SourceFile, base: string, violations: GuardViolation[]): void {
  const filePath = sf.getFilePath();
  if (base === "feature.ts" && isFeatureRootFile(filePath)) {
    const lines = sf.getEndLineNumber();
    if (lines > MAX_FEATURE_TS_LINES && !isIgnoredFile(sf)) {
      violations.push({
        file: filePath,
        line: 1,
        message: `feature.ts has ${lines} lines (max ${MAX_FEATURE_TS_LINES}) — move handlers to handlers/, schemas to schema/, logic to lib/`,
      });
    }
  }
}

// The widget galleries and the screens-nav recipe exist to show custom screens registered through
// r.screen; a declarative screen type would remove what they demonstrate.
const CUSTOM_SCREEN_SHOWCASES =
  /(?:^|\/)samples\/(?:apps\/(?:showcase|styleguide)|recipes\/screens-nav)\//;

// 3. type: "custom" without an allowlist tag
function checkCustomScreens(sf: SourceFile, violations: GuardViolation[]): void {
  if (CUSTOM_SCREEN_SHOWCASES.test(sf.getFilePath())) return;
  for (const prop of propertyAssignmentsOf(sf)) {
    if (prop.getName() !== "type") continue;
    const init = prop.getInitializer();
    if (init === undefined || init.getKind() !== SyntaxKind.StringLiteral) continue;
    if (init.asKindOrThrow(SyntaxKind.StringLiteral).getLiteralText() !== "custom") continue;
    // r.screen context only: the surrounding call target must end in .screen.
    const call = prop.getFirstAncestorByKind(SyntaxKind.CallExpression);
    if (call === undefined || !call.getExpression().getText().endsWith(".screen")) continue;
    // Only the screen's own config declares its type; nested `{ type: "custom" }` objects are widget config.
    if (prop.getParent() !== call.getArguments()[0]) continue;
    if (hasIgnoreTag(call, IGNORE_TAG) || hasIgnoreTag(prop, IGNORE_TAG)) continue;
    violations.push({
      file: sf.getFilePath(),
      line: prop.getStartLineNumber(),
      message: `r.screen type:"custom" without allowlist tag — use a declarative screen type or // ${IGNORE_TAG} <reason>`,
    });
  }
}

const DIRECTIVE_HEAD_CHARS = 600;
const FEATURE_RELATIVE_PATH =
  /(?:(?:src\/features|packages\/bundled-features\/src)\/[^/]+|samples\/recipes\/[^/]+\/src(?!\/features\/))\/(.+)$/;

const PATH_IMPLIED_RUNTIME_DIRS = ["dev/", "scripts/"];

// 4. runtime-client marker instead of the path
function clientMarkerViolation(sf: SourceFile): GuardViolation | undefined {
  const filePath = sf.getFilePath();
  const featureRelative = FEATURE_RELATIVE_PATH.exec(filePath)?.[1];
  const hasClientMarker =
    featureRelative !== undefined &&
    directiveInHead(sf.getFullText().slice(0, DIRECTIVE_HEAD_CHARS)) === "client";
  if (!hasClientMarker || isIgnoredFile(sf)) return undefined;
  const underWeb = featureRelative.startsWith("web/") || /^web\.tsx?$/.test(featureRelative);
  const runtimeFromPath = PATH_IMPLIED_RUNTIME_DIRS.some((dir) => featureRelative.startsWith(dir));
  const message = underWeb
    ? "redundant @runtime client marker — files under web/ are client by path"
    : runtimeFromPath
      ? "@runtime client marker under dev/ or scripts/ — the path already sets the runtime; remove the marker (bun kumiko codemod feature-layout . --write)"
      : "client code outside web/ — move it under web/ (bun kumiko codemod feature-layout . --write)";
  return { file: filePath, line: 1, message };
}

export const guard: AstGuard = {
  name: "App-Feature-Structure Guard (App-Repos)",
  ignoreTag: IGNORE_TAG,
  scan: SCAN,
  hint:
    "Convention: feature.ts is registration only, screens live under web/ (one file per screen), handlers under handlers/, " +
    `domain logic under lib/. Custom screens need // ${IGNORE_TAG} <reason> (declarative screen types are the default).`,
  run(files: readonly SourceFile[]) {
    const violations: GuardViolation[] = [];
    for (const sf of files) {
      const filePath = sf.getFilePath();
      if (EXCLUDE.test(filePath)) continue;
      const base = path.basename(filePath);
      checkWebMonolith(sf, base, violations);
      checkRootJsx(sf, base, violations);
      checkFeatureTsSize(sf, base, violations);
      checkCustomScreens(sf, violations);
      const markerViolation = clientMarkerViolation(sf);
      if (markerViolation !== undefined) violations.push(markerViolation);
    }
    return { violations };
  },
};

if (import.meta.main) runStandalone(guard);
