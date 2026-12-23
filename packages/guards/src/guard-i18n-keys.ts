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
  type ExportDeclaration,
  type Identifier,
  Node,
  type ObjectLiteralExpression,
  Project,
  type SourceFile,
  SyntaxKind,
} from "ts-morph";
import { callExpressionsOf } from "./_lib/descendants-of-kind";
import { type AstGuard, type GuardOutcome, runStandalone, type ScanSpec } from "./_lib/guard-kit";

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

function collectUsedKeys(sf: SourceFile): UsedKey[] {
  const keys: UsedKey[] = [];
  for (const call of callExpressionsOf(sf)) {
    const exprText = call.getExpression().getText();
    if (exprText !== "t" && !/(^|\.)t$/.test(exprText)) continue;
    const args = call.getArguments();
    if (args.length === 0) continue;
    const first = args[0];
    if (
      !first?.isKind(SyntaxKind.StringLiteral) &&
      !first?.isKind(SyntaxKind.NoSubstitutionTemplateLiteral)
    )
      continue;
    const literal = first.getLiteralText();
    if (!literal.includes(":")) continue;
    keys.push({
      key: literal,
      file: relFile(sf),
      line: call.getStartLineNumber(),
    });
  }
  return keys;
}

function findEnclosingFeatureName(node: Node): string | null {
  let cur: Node | undefined = node.getParent();
  while (cur) {
    if (cur.isKind(SyntaxKind.CallExpression)) {
      const call = cur;
      if (call.getExpression().getText() === "defineFeature") {
        const first = call.getArguments()[0];
        if (first?.isKind(SyntaxKind.StringLiteral)) {
          return first.getLiteralText();
        }
      }
    }
    cur = cur.getParent();
  }
  return null;
}

type KeyEntry = { key: string; line: number };

function extractKeysFromTranslationsObject(obj: ObjectLiteralExpression): KeyEntry[] {
  const out: KeyEntry[] = [];
  for (const prop of obj.getProperties()) {
    if (!prop.isKind(SyntaxKind.PropertyAssignment)) continue;
    const nameNode = prop.getNameNode();
    let keyName: string;
    if (nameNode.isKind(SyntaxKind.StringLiteral)) {
      keyName = nameNode.getLiteralText();
    } else if (nameNode.isKind(SyntaxKind.Identifier)) {
      keyName = nameNode.getText();
    } else continue;

    if (!prop.getInitializer()?.isKind(SyntaxKind.ObjectLiteralExpression)) continue;
    out.push({ key: keyName, line: prop.getStartLineNumber() });
  }
  return out;
}

function extractLocaleFirstKeys(obj: ObjectLiteralExpression): KeyEntry[] {
  const localeMaps = new Map<string, ObjectLiteralExpression>();
  for (const prop of obj.getProperties()) {
    if (!prop.isKind(SyntaxKind.PropertyAssignment)) continue;
    const localeName = prop.getNameNode().getText();
    const init = prop.getInitializer();
    if (init?.isKind(SyntaxKind.ObjectLiteralExpression)) {
      localeMaps.set(localeName, init);
    }
  }
  if (!localeMaps.has("de") && !localeMaps.has("en")) return [];

  const keySet = new Set<string>();
  for (const map of localeMaps.values()) {
    for (const prop of map.getProperties()) {
      if (!prop.isKind(SyntaxKind.PropertyAssignment)) continue;
      const nameNode = prop.getNameNode();
      if (nameNode.isKind(SyntaxKind.StringLiteral)) {
        keySet.add(nameNode.getLiteralText());
      }
    }
  }

  return [...keySet].map((key) => ({ key, line: obj.getStartLineNumber() }));
}

function pushDefined(defined: DefinedKey[], fullKey: string, file: string, line: number): void {
  defined.push({ fullKey, file, line });
}

function addDefinedEntries(
  defined: DefinedKey[],
  entries: KeyEntry[],
  file: string,
  featureName: string | null,
): void {
  for (const entry of entries) {
    if (entry.key.includes(":")) {
      pushDefined(defined, entry.key, file, entry.line);
      continue;
    }
    if (featureName) {
      pushDefined(defined, `${featureName}:${entry.key}`, file, entry.line);
    }
  }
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
  const props = obj.getProperties().filter((p) => p.isKind(SyntaxKind.PropertyAssignment));
  if (props.length === 0) return false;
  const localeRe = /^(de|en|fr|es|it|nl|pt)$/;
  return props.every((p) => localeRe.test(p.getNameNode().getText()));
}

function collectBundleDefinedKeys(sf: SourceFile): DefinedKey[] {
  const filePath = sf.getFilePath();
  if (!isI18nBundleFile(filePath)) return [];

  const defined: DefinedKey[] = [];
  const featureName = featureFromPath(filePath);

  for (const decl of sf.getVariableDeclarations()) {
    const obj = objectLiteralFromInitializer(decl.getInitializer());
    if (!obj) continue;

    if (isLocaleFirstBundle(obj)) {
      addDefinedEntries(defined, extractLocaleFirstKeys(obj), relFile(sf), featureName);
      continue;
    }

    const keyFirst = extractKeysFromTranslationsObject(obj);
    if (keyFirst.length > 0) {
      addDefinedEntries(defined, keyFirst, relFile(sf), featureName);
    }
  }

  return defined;
}

type VariableDeclarationResolver = (identifier: Identifier) => Node | undefined;

// getDefinitionNodes() follows "go to definition" through an import alias to the real
// declaration (possibly in another file) instead of stopping at the ImportSpecifier;
// plain getSymbol().getDeclarations() only resolved a same-file const.
const resolveByLanguageService: VariableDeclarationResolver = (identifier) =>
  identifier.getDefinitionNodes().find((n) => n.isKind(SyntaxKind.VariableDeclaration));

// Collects the entries of one `keys:` initializer of an inline `.translations({...})` call.
function collectInlineKeysInitializer(
  defined: DefinedKey[],
  initializer: Node | undefined,
  featureName: string,
  file: string,
  resolveDeclaration: VariableDeclarationResolver,
): void {
  if (initializer?.isKind(SyntaxKind.ObjectLiteralExpression)) {
    for (const entry of extractKeysFromTranslationsObject(initializer)) {
      pushDefined(defined, `${featureName}:${entry.key}`, file, entry.line);
      if (entry.key.includes(":")) {
        pushDefined(defined, entry.key, file, entry.line);
      }
    }
  } else if (initializer?.isKind(SyntaxKind.Identifier)) {
    const decl = resolveDeclaration(initializer);
    if (decl?.isKind(SyntaxKind.VariableDeclaration)) {
      const bundleInit = decl.getInitializer();
      if (bundleInit?.isKind(SyntaxKind.ObjectLiteralExpression)) {
        for (const entry of extractKeysFromTranslationsObject(bundleInit)) {
          addDefinedEntries(defined, [entry], file, featureName);
        }
      }
    }
  }
}

function collectInlineTranslationsDefinedKeys(
  sf: SourceFile,
  resolveDeclaration: VariableDeclarationResolver = resolveByLanguageService,
): DefinedKey[] {
  const defined: DefinedKey[] = [];
  for (const call of callExpressionsOf(sf)) {
    const expr = call.getExpression();
    if (!expr.getText().endsWith(".translations")) continue;
    const args = call.getArguments();
    const first = args[0];
    if (!first?.isKind(SyntaxKind.ObjectLiteralExpression)) continue;

    const featureName = findEnclosingFeatureName(call);
    if (!featureName) continue;

    for (const prop of first.getProperties()) {
      if (!prop.isKind(SyntaxKind.PropertyAssignment)) continue;
      if (prop.getNameNode().getText() !== "keys") continue;
      collectInlineKeysInitializer(
        defined,
        prop.getInitializer(),
        featureName,
        relFile(sf),
        resolveDeclaration,
      );
    }
  }
  return defined;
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
  const files: string[] = [];
  // Workspace-linked packages are symlinks into the framework checkout.
  for (const rel of INSTALLED_FRAMEWORK_SOURCES.scanSync({
    cwd: scopeDir,
    onlyFiles: true,
    followSymlinks: true,
  })) {
    if (INSTALLED_FRAMEWORK_EXCLUDES.some((exclude) => exclude.match(rel))) continue;
    files.push(path.join(scopeDir, rel));
  }
  return files;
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

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".js"];

function moduleFileCandidates(fromFile: string, specifier: string): string[] {
  const base = path.resolve(path.dirname(fromFile), specifier);
  // Compiled output imports "./x.js" while a workspace link may only carry "./x.ts".
  const stem = base.replace(/\.(js|ts|tsx)$/, "");
  return [
    base,
    ...SOURCE_EXTENSIONS.map((ext) => stem + ext),
    ...SOURCE_EXTENSIONS.map((ext) => path.join(base, `index${ext}`)),
  ];
}

/** Resolves `keys: <identifier>` without a TypeScript program: only the files an identifier
 *  actually points to are parsed, each on its own. Follows relative imports (named and default),
 *  local and re-exports (`export { a as b }`, `export * from`, `export default x`) at any depth;
 *  cycles end through the set of visited file/name pairs. Package-name imports and namespace
 *  imports are not followed. */
function createSyntacticResolver(project: Project): VariableDeclarationResolver {
  const loadModule = (fromFile: string, specifier: string): SourceFile | undefined => {
    if (!specifier.startsWith(".")) return undefined;
    for (const candidate of moduleFileCandidates(fromFile, specifier)) {
      const known = project.getSourceFile(candidate);
      if (known) return known;
      if (!existsSync(candidate) || !SOURCE_EXTENSIONS.some((ext) => candidate.endsWith(ext))) {
        continue;
      }
      return project.createSourceFile(candidate, readFileSync(candidate, "utf8"));
    }
    return undefined;
  };

  // Returns false when this file/name pair was already entered, which is how cycles end.
  const markVisited = (visited: Set<string>, sf: SourceFile, name: string): boolean => {
    const key = `${sf.getFilePath()}#${name}`;
    if (visited.has(key)) return false;
    visited.add(key);
    return true;
  };

  const findDefaultExport = (sf: SourceFile, visited: Set<string>): Node | undefined => {
    const expression = sf.getExportAssignment((a) => !a.isExportEquals())?.getExpression();
    return expression?.isKind(SyntaxKind.Identifier)
      ? resolveName(sf, expression.getText(), visited, undefined)
      : undefined;
  };

  const findInExportDeclaration = (
    sf: SourceFile,
    exportDecl: ExportDeclaration,
    exportedName: string,
    visited: Set<string>,
  ): Node | undefined => {
    const specifier = exportDecl.getModuleSpecifierValue();
    const target = specifier ? loadModule(sf.getFilePath(), specifier) : sf;
    if (!target) return undefined;
    // `export * as ns` exposes only the namespace object, which is no variable declaration.
    if (exportDecl.getNamespaceExport()) return undefined;
    if (exportDecl.isNamespaceExport()) {
      // `export *` never forwards the default export.
      return specifier && exportedName !== "default"
        ? findExported(target, exportedName, visited)
        : undefined;
    }
    for (const named of exportDecl.getNamedExports()) {
      const exposedAs = named.getAliasNode()?.getText() ?? named.getName();
      if (exposedAs !== exportedName) continue;
      const found = specifier
        ? findExported(target, named.getName(), visited)
        : resolveName(sf, named.getName(), visited, undefined);
      if (found) return found;
    }
    return undefined;
  };

  const findExported = (
    sf: SourceFile,
    exportedName: string,
    visited: Set<string>,
  ): Node | undefined => {
    if (!markVisited(visited, sf, exportedName)) return undefined;
    if (exportedName === "default") {
      const found = findDefaultExport(sf, visited);
      if (found) return found;
    }
    const local = sf.getVariableDeclaration(exportedName);
    if (local?.isExported()) return local;
    for (const exportDecl of sf.getExportDeclarations()) {
      const found = findInExportDeclaration(sf, exportDecl, exportedName, visited);
      if (found) return found;
    }
    return undefined;
  };

  // `from` is the use site: its enclosing blocks are searched before the file level and imports.
  const resolveName = (
    sf: SourceFile,
    name: string,
    visited: Set<string>,
    from: Node | undefined,
  ): Node | undefined => {
    for (let scope = from?.getParent(); scope; scope = scope.getParent()) {
      if (!Node.isStatemented(scope)) continue;
      const declared = scope.getVariableDeclaration(name);
      if (declared) return declared;
    }
    const local = sf.getVariableDeclaration(name);
    if (local) return local;
    for (const importDecl of sf.getImportDeclarations()) {
      const importedAs =
        importDecl.getDefaultImport()?.getText() === name
          ? "default"
          : importDecl
              .getNamedImports()
              .find((named) => (named.getAliasNode()?.getText() ?? named.getName()) === name)
              ?.getName();
      if (!importedAs) continue;
      const target = loadModule(sf.getFilePath(), importDecl.getModuleSpecifierValue());
      return target ? findExported(target, importedAs, visited) : undefined;
    }
    return undefined;
  };

  return (identifier) =>
    resolveName(identifier.getSourceFile(), identifier.getText(), new Set(), identifier);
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
      for (const entry of collectInlineTranslationsDefinedKeys(sf, resolveDeclaration)) {
        keys.add(entry.fullKey);
      }
      for (const entry of collectBundleDefinedKeys(sf)) keys.add(entry.fullKey);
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
  const usedKeys: UsedKey[] = [];
  const definedKeys: DefinedKey[] = [];

  for (const sf of files) {
    const filePath = sf.getFilePath();
    if (EXCLUDE.test(filePath)) continue;
    usedKeys.push(...collectUsedKeys(sf));
    definedKeys.push(...collectInlineTranslationsDefinedKeys(sf));
    definedKeys.push(...collectBundleDefinedKeys(sf));
  }

  const definedSet = new Set(definedKeys.map((d) => d.fullKey));
  const undefinedInApp = usedKeys.filter((u) => !definedSet.has(u.key));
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
