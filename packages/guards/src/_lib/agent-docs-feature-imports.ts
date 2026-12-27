import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import {
  type ConditionalExpression,
  type FunctionDeclaration,
  Node,
  type Project,
  type SourceFile,
  SyntaxKind,
} from "ts-morph";
import { exportedFunctions, importedVariable } from "./agent-docs-module-walk";
import { compareCodepoint, parseJsonFile } from "./agent-docs-shared";
import { callExpressionsOf } from "./descendants-of-kind";

const PACKAGES_DIR = "packages";
const FEATURE_FACTORY_RE = /^create\w*Feature$/;
const SOURCE_FILE_RE = /\.tsx?$/;
const TEST_PATH_RE = /(__tests__|\.test\.tsx?$|\.d\.ts$)/;

export type FeatureImport =
  | {
      readonly kind: "resolved";
      readonly importPath: string;
      readonly exportNames: readonly string[];
      readonly call?: string;
    }
  | { readonly kind: "unresolved" };

type FeatureDefinitionSite = {
  readonly packageDir: string;
  readonly srcSegment: string;
  readonly factoryName: string | undefined;
};

function sourceFilesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf-8" })
    .filter((rel) => SOURCE_FILE_RE.test(rel) && !TEST_PATH_RE.test(rel))
    .map((rel) => join(dir, rel));
}

function stringValue(project: Project, node: Node | undefined): string | undefined {
  if (node === undefined) return undefined;
  if (Node.isStringLiteral(node)) return node.getLiteralValue();
  if (Node.isAsExpression(node)) return stringValue(project, node.getExpression());
  if (!Node.isIdentifier(node)) return undefined;
  const file = node.getSourceFile();
  const name = node.getText();
  const declaration = file.getVariableDeclaration(name) ?? importedVariable(project, file, name);
  return stringValue(project, declaration?.getInitializer());
}

function isTopLevelVariable(node: Node): boolean {
  return (
    Node.isVariableDeclaration(node) && Node.isSourceFile(node.getVariableStatement()?.getParent())
  );
}

// The factory is the enclosing function, or a module-level constant; a local
// `const feature = defineFeature(…)` inside a factory is not one.
function enclosingFactoryName(node: Node): string | undefined {
  const owner =
    node.getFirstAncestor(Node.isFunctionDeclaration) ?? node.getFirstAncestor(isTopLevelVariable);
  return Node.isFunctionDeclaration(owner) || Node.isVariableDeclaration(owner)
    ? owner.getName()
    : undefined;
}

type NamedSite = { readonly name: string; readonly site: FeatureDefinitionSite };

function definitionsInFile(
  project: Project,
  packageDir: string,
  srcDir: string,
  path: string,
): NamedSite[] {
  if (!readFileSync(path, "utf-8").includes("defineFeature(")) return [];
  return callExpressionsOf(project.addSourceFileAtPath(path))
    .filter((call) => call.getExpression().getText() === "defineFeature")
    .flatMap((call) => {
      const name = stringValue(project, call.getArguments()[0]);
      if (name === undefined) return [];
      const srcSegment = relative(srcDir, path).split(sep)[0] ?? "";
      const factoryName = enclosingFactoryName(call);
      return [{ name, site: { packageDir, srcSegment, factoryName } }];
    });
}

// Where each feature name is passed to defineFeature in a package source. A
// name defined only outside packages/ (a sample app) has no import path.
function featureDefinitionSites(
  repoRoot: string,
  project: Project,
): ReadonlyMap<string, FeatureDefinitionSite[]> {
  const packageNames = readdirSync(join(repoRoot, PACKAGES_DIR)).sort(compareCodepoint);
  const definitions = packageNames.flatMap((packageName) => {
    const packageDir = `${PACKAGES_DIR}/${packageName}`;
    const srcDir = join(repoRoot, packageDir, "src");
    return sourceFilesUnder(srcDir).flatMap((path) =>
      definitionsInFile(project, packageDir, srcDir, path),
    );
  });
  const sites = new Map<string, FeatureDefinitionSite[]>();
  for (const { name, site } of definitions) sites.set(name, [...(sites.get(name) ?? []), site]);
  return sites;
}

type ExportEntry = { readonly importPath: string; readonly file: SourceFile };

function exportEntries(repoRoot: string, project: Project, site: FeatureDefinitionSite) {
  const rel = `${site.packageDir}/package.json`;
  const parsed = parseJsonFile(rel, readFileSync(join(repoRoot, rel), "utf-8"));
  const name = isPlainObject(parsed) ? parsed["name"] : undefined;
  const exportsField = isPlainObject(parsed) ? parsed["exports"] : undefined;
  if (typeof name !== "string" || !isPlainObject(exportsField)) return [];
  const subpaths = [`./${site.srcSegment.replace(SOURCE_FILE_RE, "")}`, "."];
  return subpaths.flatMap((subpath): ExportEntry[] => {
    const target = exportsField[subpath];
    const path = isPlainObject(target) ? target["types"] : target;
    if (typeof path !== "string" || !SOURCE_FILE_RE.test(path)) return [];
    const importPath = subpath === "." ? name : `${name}/${subpath.slice(2)}`;
    const file = project.addSourceFileAtPath(join(repoRoot, site.packageDir, path));
    return [{ importPath, file }];
  });
}

const EQUALITY_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
]);

function builtByFlag(conditional: ConditionalExpression, factoryName: string): string | undefined {
  const whenTrue = conditional.getWhenTrue();
  if (!Node.isCallExpression(whenTrue) || whenTrue.getExpression().getText() !== factoryName) {
    return undefined;
  }
  const condition = conditional.getCondition();
  if (!Node.isBinaryExpression(condition) || condition.getRight().getText() !== "true") {
    return undefined;
  }
  if (!EQUALITY_OPERATORS.has(condition.getOperatorToken().getKind())) return undefined;
  const flag = condition.getLeft();
  return Node.isPropertyAccessExpression(flag) ? flag.getName() : undefined;
}

// `options.<flag> === true ? <factory>() : …` inside an exported factory means
// that factory with `{ <flag>: true }` builds the feature.
function flagCall(name: string, fn: FunctionDeclaration, factoryName: string): string | undefined {
  const body = (fn.getImplementation() ?? fn).getBody();
  const flag = body
    ?.getDescendantsOfKind(SyntaxKind.ConditionalExpression)
    .map((conditional) => builtByFlag(conditional, factoryName))
    .find((found) => found !== undefined);
  return flag === undefined ? undefined : `${name}({ ${flag}: true })`;
}

// `return { feature: <factory>() }` in an exported function: the factory answers more than the feature.
function returnsAsFeature(fn: FunctionDeclaration, factoryName: string): boolean {
  const body = (fn.getImplementation() ?? fn).getBody();
  return (
    body?.getDescendantsOfKind(SyntaxKind.PropertyAssignment).some((property) => {
      const value = property.getInitializer();
      return (
        property.getName() === "feature" &&
        Node.isCallExpression(value) &&
        value.getExpression().getText() === factoryName
      );
    }) === true
  );
}

function resolveAt(
  project: Project,
  entry: ExportEntry,
  factoryName: string | undefined,
): FeatureImport | undefined {
  const functions = exportedFunctions(project, entry.file);
  const importPath = entry.importPath;
  // A feature exported as a constant is imported by its own name, like an exported factory.
  if (
    factoryName !== undefined &&
    (functions.has(factoryName) || entry.file.getExportedDeclarations().has(factoryName))
  ) {
    return { kind: "resolved", importPath, exportNames: [factoryName] };
  }
  const factories = [...functions.keys()]
    .filter((name) => FEATURE_FACTORY_RE.test(name))
    .sort(compareCodepoint);
  for (const name of factories) {
    const fn = functions.get(name);
    const call =
      fn === undefined || factoryName === undefined ? undefined : flagCall(name, fn, factoryName);
    if (call !== undefined) return { kind: "resolved", importPath, exportNames: [name], call };
  }
  if (factories.length > 0) return { kind: "resolved", importPath, exportNames: factories };
  for (const [name, fn] of functions) {
    if (factoryName === undefined || fn === undefined || !returnsAsFeature(fn, factoryName))
      continue;
    return { kind: "resolved", importPath, exportNames: [name], call: `${name}(…).feature` };
  }
  return undefined;
}

// undefined: the feature is not defined in a package, so an app cannot import it.
export function createFeatureImportResolver(
  repoRoot: string,
  project: Project,
): (featureName: string) => FeatureImport | undefined {
  const sites = featureDefinitionSites(repoRoot, project);
  return (featureName) => {
    const candidates = sites.get(featureName);
    if (candidates === undefined) return undefined;
    for (const site of candidates) {
      for (const entry of exportEntries(repoRoot, project, site)) {
        const resolved = resolveAt(project, entry, site.factoryName);
        if (resolved !== undefined) return resolved;
      }
    }
    return { kind: "unresolved" };
  };
}
