// `kumiko-es-tables.json`: the ES tables a published package ships, read by its consumers and
// kept current by its owner.
import * as path from "node:path";
import { type FileSystemHost, Node, type Project, type SourceFile } from "ts-morph";
import { EXCLUDE, type TableId, tableIdFilePath, tableIdName } from "./es-tables";

const ROOT = process.cwd();

export type DirectWriteViolation = {
  file: string;
  line: number;
  message: string;
  neverFrozen?: boolean;
};

function memoizeByKey<V>(compute: (key: string) => V): (key: string) => V {
  const cache = new Map<string, { value: V }>();
  return (key) => {
    const cached = cache.get(key) ?? { value: compute(key) };
    cache.set(key, cached);
    return cached.value;
  };
}

const ES_TABLE_CATALOG_FILE = "kumiko-es-tables.json";

type CatalogEntry = { readonly module: string; readonly export: string };

function packageRootOf(host: FileSystemHost, filePath: string): string | undefined {
  let dir = path.dirname(filePath);
  while (dir !== path.dirname(dir)) {
    if (host.fileExistsSync(path.join(dir, "package.json"))) return dir;
    dir = path.dirname(dir);
  }
  return undefined;
}

// Source (`src/x.ts`, workspace link) and published (`dist/x.d.ts`) layouts must yield one key.
function moduleOf(packageRoot: string, filePath: string): string {
  return path
    .relative(packageRoot, filePath)
    .split(path.sep)
    .join("/")
    .replace(/^(src|dist)\//, "")
    .replace(/\.d\.ts$|\.(ts|tsx|js)$/, "");
}

function catalogKey(module: string, exportName: string): string {
  return `${module}::${exportName}`;
}

function isCatalogEntry(value: unknown): value is CatalogEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    "module" in value &&
    "export" in value &&
    typeof value.module === "string" &&
    typeof value.export === "string"
  );
}

function parseCatalog(text: string): CatalogEntry[] | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) && parsed.every(isCatalogEntry) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function readCatalogKeys(host: FileSystemHost, packageRoot: string): Set<string> {
  const catalogPath = path.join(packageRoot, ES_TABLE_CATALOG_FILE);
  if (!host.fileExistsSync(catalogPath)) return new Set();
  const entries = parseCatalog(host.readFileSync(catalogPath)) ?? [];
  return new Set(entries.map((entry) => catalogKey(entry.module, entry.export)));
}

export type ExternalEsTables = { has(tableId: TableId): boolean };

// A published package ships `kumiko-es-tables.json` (module + export of its ES tables), because
// its sources are not on disk in a consumer (only dist/*.d.ts). Missing catalog: no ES tables.
export function createExternalEsTables(project: Project): ExternalEsTables {
  const host = project.getFileSystem();
  const keysOf = memoizeByKey((root) => readCatalogKeys(host, root));
  return {
    has(tableId) {
      const filePath = tableIdFilePath(tableId);
      const root = packageRootOf(host, filePath);
      if (root === undefined) return false;
      return keysOf(root).has(catalogKey(moduleOf(root, filePath), tableIdName(tableId)));
    },
  };
}

function isPublishedPackage(host: FileSystemHost, packageRoot: string): boolean {
  try {
    const manifest: unknown = JSON.parse(host.readFileSync(path.join(packageRoot, "package.json")));
    return !(
      typeof manifest === "object" &&
      manifest !== null &&
      "private" in manifest &&
      manifest.private === true
    );
  } catch {
    return false;
  }
}

// `export const { executor, table: fooTable } = createEntityExecutor(...)` exports the table without a declaration of its own name.
function isExportedVariable(sourceFile: SourceFile | undefined, name: string): boolean {
  if (sourceFile === undefined) return false;
  if (sourceFile.getVariableDeclaration(name)?.isExported()) return true;
  return sourceFile.getVariableDeclarations().some((declaration) => {
    const nameNode = declaration.getNameNode();
    return (
      declaration.isExported() &&
      Node.isObjectBindingPattern(nameNode) &&
      nameNode.getElements().some((element) => element.getName() === name)
    );
  });
}

// Owner side: the exported scope ES tables of every published package, grouped by package root.
function deriveCatalogs(
  files: readonly SourceFile[],
  esTables: ReadonlySet<TableId>,
): Map<string, CatalogEntry[]> {
  const catalogs = new Map<string, CatalogEntry[]>();
  const firstFile = files[0];
  if (!firstFile) return catalogs;
  const project = firstFile.getProject();
  const host = project.getFileSystem();
  const scopePaths = new Set<string>(files.map((file) => file.getFilePath()));
  const isPublished = memoizeByKey((root) => isPublishedPackage(host, root));
  for (const tableId of esTables) {
    const filePath = tableIdFilePath(tableId);
    if (!scopePaths.has(filePath) || EXCLUDE.test(filePath)) continue;
    const name = tableIdName(tableId);
    if (!isExportedVariable(project.getSourceFile(filePath), name)) continue;
    const root = packageRootOf(host, filePath);
    if (root === undefined || !isPublished(root)) continue;
    const entries = catalogs.get(root) ?? [];
    entries.push({ module: moduleOf(root, filePath), export: name });
    catalogs.set(root, entries);
  }
  for (const [root, entries] of catalogs) {
    entries.sort(
      (a, b) => a.module.localeCompare(b.module, "en") || a.export.localeCompare(b.export, "en"),
    );
    catalogs.set(root, [
      ...new Map(entries.map((e) => [catalogKey(e.module, e.export), e])).values(),
    ]);
  }
  return catalogs;
}

const REWRITE_CATALOGS_COMMAND =
  'bunx kumiko-guards guards --write-baseline --guard="Direct-Entity-Writes Guard"';

// Published packages whose catalog exists on disk although they define no ES table any more.
function publishedRootsWithCatalog(files: readonly SourceFile[]): Set<string> {
  const roots = new Set<string>();
  const firstFile = files[0];
  if (!firstFile) return roots;
  const host = firstFile.getProject().getFileSystem();
  const rootOfDir = memoizeByKey((dir) => packageRootOf(host, dir));
  for (const sf of files) {
    const root = rootOfDir(path.dirname(sf.getFilePath()));
    if (root !== undefined && host.fileExistsSync(path.join(root, ES_TABLE_CATALOG_FILE))) {
      roots.add(root);
    }
  }
  return roots;
}

export function catalogViolations(
  files: readonly SourceFile[],
  esTables: ReadonlySet<TableId>,
): DirectWriteViolation[] {
  const firstFile = files[0];
  if (!firstFile) return [];
  const host = firstFile.getProject().getFileSystem();
  const expected = deriveCatalogs(files, esTables);
  const roots = new Set([...expected.keys(), ...publishedRootsWithCatalog(files)]);
  const violations: DirectWriteViolation[] = [];
  for (const root of roots) {
    const wanted = new Set((expected.get(root) ?? []).map((e) => catalogKey(e.module, e.export)));
    const actual = readCatalogKeys(host, root);
    const missing = [...wanted].filter((key) => !actual.has(key));
    const surplus = [...actual].filter((key) => !wanted.has(key));
    const detail = Object.entries({ missing, surplus })
      .filter(([, keys]) => keys.length > 0)
      .map(([label, keys]) => `${label}: ${keys.join(", ")}`)
      .join("; ");
    if (!detail) continue;
    const catalogPath = path.join(root, ES_TABLE_CATALOG_FILE);
    violations.push({
      file: path.relative(ROOT, catalogPath),
      line: 0,
      message: `ES table catalog out of date (${detail}). Rewrite it: ${REWRITE_CATALOGS_COMMAND}`,
      neverFrozen: true,
    });
  }
  return violations;
}

export function writeCatalogs(files: readonly SourceFile[], esTables: ReadonlySet<TableId>): void {
  const firstFile = files[0];
  if (!firstFile) throw new Error("No scanned files: refusing to rewrite ES table catalogs");
  const host = firstFile.getProject().getFileSystem();
  const expected = deriveCatalogs(files, esTables);
  for (const root of publishedRootsWithCatalog(files)) {
    if (!expected.has(root)) host.deleteSync(path.join(root, ES_TABLE_CATALOG_FILE));
  }
  for (const [root, entries] of expected) {
    host.writeFileSync(
      path.join(root, ES_TABLE_CATALOG_FILE),
      `${JSON.stringify(entries, null, 2)}\n`,
    );
  }
}
