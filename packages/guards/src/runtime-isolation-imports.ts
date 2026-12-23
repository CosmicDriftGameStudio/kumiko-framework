// The import graph of the runtime-isolation guard: which edges carry runtime
// weight, what they resolve to and what a browser bundle reaches through them.

import { existsSync } from "node:fs";
import {
  type ExportDeclaration,
  type ImportDeclaration,
  type Project,
  type SourceFile,
  ts,
} from "ts-morph";

/**
 * An import declaration that survives `verbatimModuleSyntax` stripping and
 * therefore carries real runtime weight. Shared by the direct-edge check and
 * the client-reachability walk so both agree on what counts as an edge.
 */
export function isValueImport(decl: ImportDeclaration): boolean {
  if (decl.isTypeOnly()) return false;
  const named = decl.getNamedImports();
  const onlyTypeSpecifiers =
    named.length > 0 &&
    named.every((n) => n.isTypeOnly()) &&
    !decl.getDefaultImport() &&
    !decl.getNamespaceImport();
  return !onlyTypeSpecifiers;
}

export type ValueModuleEdge = {
  readonly spec: string;
  readonly targetPath: string;
  readonly line: number;
  /** Imported or re-exported binding names; "default" and "*" for default and namespace/star forms. */
  readonly names: readonly string[];
};

function importedNames(decl: ImportDeclaration): string[] {
  const names = decl.getNamedImports().map((n) => n.getName());
  if (decl.getDefaultImport()) names.push("default");
  if (decl.getNamespaceImport()) names.push("*");
  return names;
}

function reExportedNames(decl: ExportDeclaration): string[] {
  const named = decl.getNamedExports();
  return named.length > 0 ? named.map((n) => n.getName()) : ["*"];
}

function isValueReExport(decl: ExportDeclaration): boolean {
  if (decl.isTypeOnly()) return false;
  const named = decl.getNamedExports();
  return named.length === 0 || !named.every((n) => n.isTypeOnly());
}

function edgesOf(
  decl: ImportDeclaration | ExportDeclaration,
  names: readonly string[],
): ValueModuleEdge[] {
  const spec = decl.getModuleSpecifierValue();
  const targetPath = resolveImportTargetPath(decl);
  if (!targetPath || spec === undefined) return [];
  return [{ spec, targetPath, line: decl.getStartLineNumber(), names }];
}

/**
 * Every runtime-weighted edge out of a file: value imports plus value
 * re-exports (`export { x } from`, `export * from`) — barrels are how most
 * client entries reach runtime code. Shared by the direct-edge check and the
 * reachability walk so both see the same edge set.
 */
export function valueModuleEdges(sf: SourceFile): ValueModuleEdge[] {
  return [
    ...sf
      .getImportDeclarations()
      .filter(isValueImport)
      .flatMap((decl) => edgesOf(decl, importedNames(decl))),
    ...sf
      .getExportDeclarations()
      .filter(isValueReExport)
      .flatMap((decl) => edgesOf(decl, reExportedNames(decl))),
  ];
}

const moduleResolutionCaches = new WeakMap<Project, ts.ModuleResolutionCache>();
const javaScriptExtensions: ReadonlySet<string> = new Set([
  ts.Extension.Js,
  ts.Extension.Jsx,
  ts.Extension.Mjs,
  ts.Extension.Cjs,
]);

/**
 * Resolve an import or re-export to its target file path without touching the
 * type checker. ts-morph's `getModuleSpecifierSourceFile()` goes through
 * `getSymbol()`, which creates the full program and binds every file: on a
 * multi-repo scan that doubled the RSS past the CI runner's memory. Plain
 * `ts.resolveModuleName` yields the same real paths for workspace files. JS
 * targets are dropped unless `allowJs` is on, because the program never
 * contained them either.
 */
export function resolveImportTargetPath(
  decl: ImportDeclaration | ExportDeclaration,
): string | undefined {
  const spec = decl.getModuleSpecifierValue();
  if (spec === undefined) return undefined;
  const project = decl.getProject();
  const options = project.getCompilerOptions();
  const host = project.getModuleResolutionHost();
  let cache = moduleResolutionCaches.get(project);
  if (!cache) {
    cache = ts.createModuleResolutionCache(
      host.getCurrentDirectory?.() ?? process.cwd(),
      ts.sys.useCaseSensitiveFileNames
        ? (fileName) => fileName
        : (fileName) => fileName.toLowerCase(),
      options,
    );
    moduleResolutionCaches.set(project, cache);
  }
  const resolved = ts.resolveModuleName(
    spec,
    decl.getSourceFile().getFilePath(),
    options,
    host,
    cache,
  ).resolvedModule;
  if (!resolved) return undefined;
  if (!options.allowJs && javaScriptExtensions.has(resolved.extension)) return undefined;
  return resolved.resolvedFileName;
}

/**
 * Map dist declaration files back to src. Project References make ts-morph
 * resolve imports to `.d.ts` under `dist/`; classification and the reachable
 * set must use the same path.
 */
export function toEffectivePath(filePath: string): string {
  if (!filePath.endsWith(".d.ts") || !filePath.includes("/dist/")) return filePath;
  const base = filePath.replace("/dist/", "/src/").replace(/\.d\.ts$/, "");
  return [`${base}.ts`, `${base}.tsx`].find((source) => existsSync(source)) ?? filePath;
}

export function isInstalledOrBuiltPath(filePath: string): boolean {
  return filePath.includes("/node_modules/") || filePath.includes("/dist/");
}

/**
 * BFS over value-import edges starting at every file `isEntry` accepts.
 * Files reached this way are part of a browser bundle even when nothing in
 * their own path/directive/workspace marks them "client" — a plain helper
 * file, several hops from `src/client-*.tsx`, value-importing a server
 * subpath is exactly the drift this catches. Crossing into node_modules is
 * fine (ts-morph resolves workspace symlinks to the real package file);
 * only literal `node_modules/`/`dist/` targets are excluded, matching the
 * direct-edge check.
 */
export function computeClientReachablePaths(
  sourceFiles: readonly SourceFile[],
  isEntry: (sourceFile: SourceFile) => boolean,
  /** Filled with file -> the file it was first reached from, for `clientImportChain`. */
  reachedFrom?: Map<string, string>,
): ReadonlySet<string> {
  const reached = new Set<string>();
  const queue: SourceFile[] = sourceFiles.filter(isEntry);
  for (let sf = queue.shift(); sf; sf = queue.shift()) {
    const fp = toEffectivePath(sf.getFilePath());
    if (isInstalledOrBuiltPath(fp) || reached.has(fp)) continue;
    reached.add(fp);
    const project = sf.getProject();
    for (const edge of valueModuleEdges(sf)) {
      const targetPath = toEffectivePath(edge.targetPath);
      if (isInstalledOrBuiltPath(targetPath) || reached.has(targetPath)) continue;
      if (reachedFrom && !reachedFrom.has(targetPath)) reachedFrom.set(targetPath, fp);
      queue.push(project.getSourceFile(targetPath) ?? project.addSourceFileAtPath(targetPath));
    }
  }
  return reached;
}

/** Entry-first import chain to `file`, built from `computeClientReachablePaths`' `reachedFrom`. */
export function clientImportChain(
  file: string,
  reachedFrom: ReadonlyMap<string, string>,
): readonly string[] {
  const chain = [file];
  for (let prev = reachedFrom.get(file); prev !== undefined; prev = reachedFrom.get(prev)) {
    if (chain.includes(prev)) break;
    chain.unshift(prev);
  }
  return chain;
}
