#!/usr/bin/env bun
/**
 * Guard: i18n keys must be defined before they are used.
 *
 * Scan: t() calls in app tsx, definitions from r.translations and i18n bundles.
 * Declarative screen/nav keys and per-feature locale completeness: validateBoot (runtime).
 *
 * Usage:
 *   bun guards/guard-i18n-keys.ts
 */

import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { Glob } from "bun";
import {
  Node,
  type ObjectLiteralExpression,
  Project,
  type PropertyName,
  type SourceFile,
  SyntaxKind,
} from "ts-morph";
import { callExpressionsOf } from "./_lib/descendants-of-kind";
import { type AstGuard, type GuardOutcome, runStandalone, type ScanSpec } from "./_lib/guard-kit";
import {
  createSyntacticResolver,
  type VariableDeclarationResolver,
} from "./_lib/syntactic-declaration-resolver";

const ROOT = process.cwd();

const SCAN: ScanSpec = {
  scope: "source",
  extensions: ["ts", "tsx"],
  frameworkWithin: ["packages/*/src/**", "samples/apps/*/src/**", "samples/recipes/*/src/**"],
};
const EXCLUDE = /(__tests__|\.test\.tsx?$|\.integration\.tsx?$|\.d\.ts$)/;

interface UsedKey {
  key: string;
  file: string;
  line: number;
}

interface DefinedKey {
  fullKey: string;
  file: string;
  line: number;
}

function relFile(sf: SourceFile): string {
  return path.relative(ROOT, sf.getFilePath());
}

function featureFromPath(filePath: string): string | null {
  const rel = path.relative(ROOT, filePath);
  const m = rel.match(/src\/features\/([^/]+)\//);
  return m?.[1] ?? null;
}

function isI18nBundleFile(filePath: string): boolean {
  return (
    /\/i18n\//.test(filePath) ||
    // Flat single-file bundle (src/i18n.ts), same status as src/i18n/index.ts.
    /\/i18n\.(ts|js)$/.test(filePath) ||
    /\/features\/[^/]+\/i18n\./.test(filePath) ||
    // Covers any depth below bundled-features/src/<feature>/
    // (e.g. also .../schema/i18n.ts), not just exactly one level.
    /bundled-features\/(src|dist)\/.*\/i18n\.(ts|js)$/.test(filePath)
  );
}

function stringLiteralText(node: Node | undefined): string | undefined {
  if (
    node?.isKind(SyntaxKind.StringLiteral) ||
    node?.isKind(SyntaxKind.NoSubstitutionTemplateLiteral)
  ) {
    return node.getLiteralText();
  }
  return undefined;
}

function collectUsedKeys(sf: SourceFile): UsedKey[] {
  return callExpressionsOf(sf).flatMap((call) => {
    if (!/(^|\.)t$/.test(call.getExpression().getText())) return [];
    const key = stringLiteralText(call.getArguments()[0]);
    if (!key?.includes(":")) return [];
    return [{ key, file: relFile(sf), line: call.getStartLineNumber() }];
  });
}

function findEnclosingFeatureName(node: Node): string | null {
  for (const ancestor of node.getAncestors()) {
    if (!ancestor.isKind(SyntaxKind.CallExpression)) continue;
    if (ancestor.getExpression().getText() !== "defineFeature") continue;
    const first = ancestor.getArguments()[0];
    if (first?.isKind(SyntaxKind.StringLiteral)) return first.getLiteralText();
  }
  return null;
}

type KeyEntry = { key: string; line: number };

function assignmentsIn(obj: ObjectLiteralExpression) {
  return obj.getProperties().filter(Node.isPropertyAssignment);
}

function plainKeyName(nameNode: PropertyName): string | undefined {
  if (Node.isStringLiteral(nameNode)) return nameNode.getLiteralText();
  return Node.isIdentifier(nameNode) ? nameNode.getText() : undefined;
}

function extractKeysFromTranslationsObject(obj: ObjectLiteralExpression): KeyEntry[] {
  return assignmentsIn(obj).flatMap((prop) => {
    const key = plainKeyName(prop.getNameNode());
    if (key === undefined) return [];
    if (!prop.getInitializer()?.isKind(SyntaxKind.ObjectLiteralExpression)) return [];
    return [{ key, line: prop.getStartLineNumber() }];
  });
}

function extractLocaleFirstKeys(obj: ObjectLiteralExpression): KeyEntry[] {
  const localeMaps = new Map(
    assignmentsIn(obj).flatMap((prop) => {
      const init = prop.getInitializer();
      if (!init?.isKind(SyntaxKind.ObjectLiteralExpression)) return [];
      return [[prop.getNameNode().getText(), init] as const];
    }),
  );
  if (!localeMaps.has("de") && !localeMaps.has("en")) return [];

  const keys = [...localeMaps.values()]
    .flatMap(assignmentsIn)
    .map((prop) => prop.getNameNode())
    .filter((nameNode) => Node.isStringLiteral(nameNode))
    .map((nameNode) => nameNode.getLiteralText());
  return [...new Set(keys)].map((key) => ({ key, line: obj.getStartLineNumber() }));
}

function definedEntries(
  entries: KeyEntry[],
  file: string,
  featureName: string | null,
): DefinedKey[] {
  return entries.flatMap(({ key, line }) => {
    if (key.includes(":")) return [{ fullKey: key, file, line }];
    return featureName ? [{ fullKey: `${featureName}:${key}`, file, line }] : [];
  });
}

function objectLiteralFromInitializer(node: Node | undefined): ObjectLiteralExpression | undefined {
  if (!node) return undefined;
  if (node.isKind(SyntaxKind.ObjectLiteralExpression)) return node;
  if (
    node.isKind(SyntaxKind.AsExpression) ||
    node.isKind(SyntaxKind.ParenthesizedExpression) ||
    node.isKind(SyntaxKind.SatisfiesExpression)
  ) {
    return objectLiteralFromInitializer(node.getExpression());
  }
  return undefined;
}

function isLocaleFirstBundle(obj: ObjectLiteralExpression): boolean {
  const props = assignmentsIn(obj);
  const localeRe = /^(de|en|fr|es|it|nl|pt)$/;
  return props.length > 0 && props.every((p) => localeRe.test(p.getNameNode().getText()));
}

function collectBundleDefinedKeys(sf: SourceFile): DefinedKey[] {
  const filePath = sf.getFilePath();
  if (!isI18nBundleFile(filePath)) return [];

  const featureName = featureFromPath(filePath);
  return sf.getVariableDeclarations().flatMap((decl) => {
    const obj = objectLiteralFromInitializer(decl.getInitializer());
    if (!obj) return [];
    const entries = isLocaleFirstBundle(obj)
      ? extractLocaleFirstKeys(obj)
      : extractKeysFromTranslationsObject(obj);
    return definedEntries(entries, relFile(sf), featureName);
  });
}

// getDefinitionNodes() follows "go to definition" through an import alias to the real
// declaration (possibly in another file) instead of stopping at the ImportSpecifier;
// plain getSymbol().getDeclarations() only resolved a same-file const.
const resolveByLanguageService: VariableDeclarationResolver = (identifier) =>
  identifier.getDefinitionNodes().find((n) => n.isKind(SyntaxKind.VariableDeclaration));

// The defined keys of one `keys:` initializer of an inline `.translations({...})` call.
function inlineKeysOf(
  initializer: Node | undefined,
  { featureName, file }: { featureName: string; file: string },
  resolveDeclaration: VariableDeclarationResolver,
): DefinedKey[] {
  if (initializer?.isKind(SyntaxKind.ObjectLiteralExpression)) {
    return extractKeysFromTranslationsObject(initializer).flatMap(({ key, line }) => {
      const prefixed = { fullKey: `${featureName}:${key}`, file, line };
      return key.includes(":") ? [prefixed, { fullKey: key, file, line }] : [prefixed];
    });
  }
  if (!initializer?.isKind(SyntaxKind.Identifier)) return [];
  const decl = resolveDeclaration(initializer);
  if (!decl?.isKind(SyntaxKind.VariableDeclaration)) return [];
  const bundleInit = decl.getInitializer();
  if (!bundleInit?.isKind(SyntaxKind.ObjectLiteralExpression)) return [];
  return definedEntries(extractKeysFromTranslationsObject(bundleInit), file, featureName);
}

function collectInlineTranslationsDefinedKeys(
  sf: SourceFile,
  resolveDeclaration: VariableDeclarationResolver = resolveByLanguageService,
): DefinedKey[] {
  return callExpressionsOf(sf).flatMap((call) => {
    if (!call.getExpression().getText().endsWith(".translations")) return [];
    const first = call.getArguments()[0];
    if (!first?.isKind(SyntaxKind.ObjectLiteralExpression)) return [];

    const featureName = findEnclosingFeatureName(call);
    if (!featureName) return [];

    return assignmentsIn(first)
      .filter((prop) => prop.getNameNode().getText() === "keys")
      .flatMap((prop) =>
        inlineKeysOf(prop.getInitializer(), { featureName, file: relFile(sf) }, resolveDeclaration),
      );
  });
}

/** Framework monorepo ships English-only core bundles; locale packages opt in separately. */
export function isFrameworkMonorepo(root: string): boolean {
  return existsSync(path.join(root, "packages/framework/package.json"));
}

// Published packages ship `dist` (compiled JS) only; workspace links also carry `src`.
const INSTALLED_FRAMEWORK_SOURCES = new Glob("kumiko-*/{src,dist}/**/*.{ts,tsx,js}");
const INSTALLED_FRAMEWORK_EXCLUDES = [
  "kumiko-*/**/__tests__/**",
  "kumiko-*/**/*.test.{ts,tsx,js}",
  "kumiko-*/**/*.d.ts",
].map((pattern) => new Glob(pattern));

// Globs stay relative to the scope dir: ts-morph's absolute globs walk from `/` when the scope lies
// outside process.cwd(), and glob characters in the scope path itself would match sibling dirs.
function findInstalledFrameworkSources(scopeDir: string): string[] {
  // Workspace-linked packages are symlinks into the framework checkout.
  const scan = { cwd: scopeDir, onlyFiles: true, followSymlinks: true };
  return [...INSTALLED_FRAMEWORK_SOURCES.scanSync(scan)]
    .filter((rel) => !INSTALLED_FRAMEWORK_EXCLUDES.some((exclude) => exclude.match(rel)))
    .map((rel) => path.join(scopeDir, rel));
}

/** Every `node_modules/@cosmicdrift` from the app root upwards: Node resolves per package, so an app's own
 *  scope dir (a few linked packages) must not hide the hoisted one of the bun workspace above it. */
function findInstalledScopeDirs(root: string): string[] {
  const dirs: string[] = [];
  let curr = path.resolve(root);
  for (;;) {
    const candidate = path.join(curr, "node_modules/@cosmicdrift");
    if (existsSync(candidate)) dirs.push(candidate);
    const parent = path.dirname(curr);
    if (parent === curr) return dirs;
    curr = parent;
  }
}

// Cheap pre-filter: only these files can define keys; everything else is never parsed.
function mayDefineKeys(filePath: string, text: string): boolean {
  return isI18nBundleFile(filePath) || text.includes(".translations");
}

/** Keys the installed framework packages define, so an app may use them without redefining. */
export function collectInstalledFrameworkKeys(root: string = ROOT): Set<string> {
  if (isFrameworkMonorepo(root)) return new Set();
  // Files are parsed one by one into an in-memory project and never type-checked: loading the
  // thousands of installed files as one program needs gigabytes.
  const project = new Project({
    useInMemoryFileSystem: true,
    skipAddingFilesFromTsConfig: true,
    compilerOptions: { allowJs: true },
  });
  const resolveDeclaration = createSyntacticResolver(project);
  const keys = new Set<string>();
  for (const scopeDir of findInstalledScopeDirs(root)) {
    for (const file of findInstalledFrameworkSources(scopeDir)) {
      const text = readFileSync(file, "utf8");
      if (!mayDefineKeys(file, text)) continue;
      const sf = project.getSourceFile(file) ?? project.createSourceFile(file, text);
      const defined = [
        ...collectInlineTranslationsDefinedKeys(sf, resolveDeclaration),
        ...collectBundleDefinedKeys(sf),
      ];
      for (const entry of defined) keys.add(entry.fullKey);
    }
  }
  return keys;
}

export type I18nKeysRunOptions = {
  /** Inject the framework keys of the installed packages — tests must not scan node_modules. */
  readonly installedFrameworkKeys?: () => ReadonlySet<string>;
};

export function checkI18nKeys(
  files: readonly SourceFile[],
  options: I18nKeysRunOptions = {},
): GuardOutcome {
  const scanned = files.filter((sf) => !EXCLUDE.test(sf.getFilePath()));
  const definedKeys = scanned.flatMap((sf) => [
    ...collectInlineTranslationsDefinedKeys(sf),
    ...collectBundleDefinedKeys(sf),
  ]);
  const definedSet = new Set(definedKeys.map((d) => d.fullKey));
  const undefinedInApp = scanned.flatMap(collectUsedKeys).filter((u) => !definedSet.has(u.key));
  // Scanning node_modules is slow; only pay for it when a key is unresolved.
  const installedKeys =
    undefinedInApp.length === 0
      ? new Set<string>()
      : (options.installedFrameworkKeys ?? collectInstalledFrameworkKeys)();
  const missing = undefinedInApp.filter((u) => !installedKeys.has(u.key));
  return {
    violations: missing.map((m) => ({
      file: m.file,
      line: m.line,
      message: `used key without a definition: "${m.key}"`,
    })),
  };
}

export const guard: AstGuard = {
  name: "i18n-Keys Guard",
  scan: SCAN,
  hint: "Used i18n key without a definition — add the key to the feature's translations map.",
  run(files) {
    return checkI18nKeys(files);
  },
};

if (import.meta.main) runStandalone(guard);
