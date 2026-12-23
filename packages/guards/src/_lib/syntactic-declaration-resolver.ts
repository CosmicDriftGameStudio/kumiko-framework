import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import {
  type ExportDeclaration,
  type ExportSpecifier,
  type Identifier,
  type ImportDeclaration,
  type ImportSpecifier,
  Node,
  type Project,
  type SourceFile,
  SyntaxKind,
} from "ts-morph";

export type VariableDeclarationResolver = (identifier: Identifier) => Node | undefined;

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

function bindingNameOf(specifier: ImportSpecifier | ExportSpecifier): string {
  return specifier.getAliasNode()?.getText() ?? specifier.getName();
}

/** The name under which the imported module exports what `importDecl` binds as `localName`. */
export function importedNameOf(
  importDecl: ImportDeclaration,
  localName: string,
): string | undefined {
  if (importDecl.getDefaultImport()?.getText() === localName) return "default";
  return importDecl
    .getNamedImports()
    .find((named) => bindingNameOf(named) === localName)
    ?.getName();
}

export function exportSpecifiersFor(
  exportDecl: ExportDeclaration,
  exportedName: string,
): ExportSpecifier[] {
  return exportDecl.getNamedExports().filter((named) => bindingNameOf(named) === exportedName);
}

/** Resolves `keys: <identifier>` without a TypeScript program: only the files an identifier
 *  actually points to are parsed, each on its own. Follows relative imports (named and default),
 *  local and re-exports (`export { a as b }`, `export * from`, `export default x`) at any depth;
 *  cycles end through the set of visited file/name pairs. Package-name imports and namespace
 *  imports are not followed. */
export function createSyntacticResolver(project: Project): VariableDeclarationResolver {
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
    for (const named of exportSpecifiersFor(exportDecl, exportedName)) {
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
      const importedAs = importedNameOf(importDecl, name);
      if (!importedAs) continue;
      const target = loadModule(sf.getFilePath(), importDecl.getModuleSpecifierValue());
      return target ? findExported(target, importedAs, visited) : undefined;
    }
    return undefined;
  };

  return (identifier) =>
    resolveName(identifier.getSourceFile(), identifier.getText(), new Set(), identifier);
}
