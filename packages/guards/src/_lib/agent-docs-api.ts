import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { Node, type Project, type SourceFile, type VariableDeclaration } from "ts-morph";
import {
  type ApiTypeDeclaration,
  isApiTypeDeclaration,
  isInternalApi,
  referencedTypeNodes,
} from "./agent-docs-api-nodes";
import { renderApiDeclaration } from "./agent-docs-api-render";
import { compareCodepoint, finishFile, parseJsonFile, table } from "./agent-docs-shared";

type ApiEntry = { readonly packageDir: string; readonly subpath: string };

const API_ENTRIES: readonly ApiEntry[] = [
  { packageDir: "packages/framework", subpath: "./engine" },
  { packageDir: "packages/framework", subpath: "./errors" },
  { packageDir: "packages/framework", subpath: "./ui-types" },
  { packageDir: "packages/framework", subpath: "./db" },
  { packageDir: "packages/framework", subpath: "./event-store" },
  { packageDir: "packages/framework", subpath: "./seeding" },
  { packageDir: "packages/renderer", subpath: "./web" },
  { packageDir: "packages/testing", subpath: "./stack" },
  { packageDir: "packages/testing", subpath: "./helpers" },
  { packageDir: "packages/dev-server", subpath: "./testing" },
];

// Bundled-feature types stay out of the closure; features.md covers them.
const TYPES_PACKAGE_DIR = "packages/types";
const PACKAGE_SCOPE_PREFIX = "@cosmicdrift/kumiko-";
const TYPES_FILE = "api/types.md";

type ResolvedEntry = {
  readonly importPath: string;
  readonly file: string;
  readonly sourceRel: string;
  readonly sourceFile: SourceFile;
};

function fieldOf(value: unknown, key: string): unknown {
  return isPlainObject(value) ? value[key] : undefined;
}

function resolveEntry(repoRoot: string, project: Project, entry: ApiEntry): ResolvedEntry {
  const packageJsonRel = `${entry.packageDir}/package.json`;
  const parsed = parseJsonFile(
    packageJsonRel,
    readFileSync(join(repoRoot, packageJsonRel), "utf-8"),
  );
  const name = fieldOf(parsed, "name");
  const typesPath = fieldOf(fieldOf(fieldOf(parsed, "exports"), entry.subpath), "types");
  if (typeof name !== "string" || typeof typesPath !== "string") {
    throw new Error(`${packageJsonRel}: needs a name and exports["${entry.subpath}"].types`);
  }
  const sourceRel = join(entry.packageDir, typesPath).split(sep).join("/");
  const subpath = entry.subpath.replace(/^\.\//, "");
  const slug = `${name.replace(PACKAGE_SCOPE_PREFIX, "")}-${subpath.replace(/\//g, "-")}`;
  return {
    importPath: `${name}/${subpath}`,
    file: `api/${slug}.md`,
    sourceRel,
    sourceFile: project.addSourceFileAtPath(join(repoRoot, sourceRel)),
  };
}

// An unresolved `export … from` silently drops its names from
// getExportedDeclarations(), which would shrink the docs without a signal.
function assertReExportsResolve(entryFiles: readonly SourceFile[]): void {
  const pending = [...entryFiles];
  const visited = new Set<SourceFile>(entryFiles);
  for (let sourceFile = pending.pop(); sourceFile !== undefined; sourceFile = pending.pop()) {
    for (const declaration of sourceFile.getExportDeclarations()) {
      const specifier = declaration.getModuleSpecifierValue();
      if (specifier === undefined) continue;
      const target = declaration.getModuleSpecifierSourceFile();
      if (target === undefined) {
        throw new Error(`${sourceFile.getFilePath()}: cannot resolve re-export "${specifier}"`);
      }
      if (!visited.has(target)) {
        visited.add(target);
        pending.push(target);
      }
    }
  }
}

// The tmp dirs of tests and symlinked checkouts reach the same file under two
// paths; comparing real paths keeps the closure filter and module headers stable.
// ts-morph serves the TypeScript lib files from memory, so they have no real path.
function realFilePath(file: SourceFile): string {
  const path = file.getFilePath();
  return existsSync(path) ? realpathSync(path) : path;
}

type ExportGroup = "Functions" | "Constants" | "Classes" | "Types";
const EXPORT_GROUP_ORDER: readonly ExportGroup[] = ["Functions", "Constants", "Classes", "Types"];

function exportGroupOf(node: Node): ExportGroup | undefined {
  if (Node.isFunctionDeclaration(node)) return "Functions";
  if (Node.isVariableDeclaration(node)) {
    const initializer = node.getInitializer();
    const isFunction =
      node.getTypeNode() === undefined &&
      initializer !== undefined &&
      (Node.isArrowFunction(initializer) || Node.isFunctionExpression(initializer));
    return isFunction ? "Functions" : "Constants";
  }
  if (Node.isEnumDeclaration(node)) return "Constants";
  if (Node.isClassDeclaration(node)) return "Classes";
  if (Node.isInterfaceDeclaration(node) || Node.isTypeAliasDeclaration(node)) return "Types";
  return undefined;
}

type ExportedApi = { readonly name: string; readonly node: Node; readonly group: ExportGroup };

function publicExportsOf(sourceFile: SourceFile): readonly ExportedApi[] {
  const found: ExportedApi[] = [];
  for (const [name, declarations] of sourceFile.getExportedDeclarations()) {
    // One node renders all overloads of its function, and each overload is a declaration.
    const firstFunction = declarations.find(Node.isFunctionDeclaration);
    for (const node of declarations) {
      if (Node.isFunctionDeclaration(node) && node !== firstFunction) continue;
      const group = exportGroupOf(node);
      if (group !== undefined && !isInternalApi(node)) found.push({ name, node, group });
    }
  }
  return found.sort((left, right) => compareCodepoint(left.name, right.name));
}

function codeBlock(lines: readonly string[]): string {
  return `\`\`\`ts\n${lines.join("\n")}\n\`\`\``;
}

function isInsideInternalMember(node: Node): boolean {
  return node
    .getAncestors()
    .some((ancestor) => !isApiTypeDeclaration(ancestor) && isInternalApi(ancestor));
}

type ReferencedDeclaration = ApiTypeDeclaration | VariableDeclaration;

function isReferencedDeclaration(node: Node): node is ReferencedDeclaration {
  return isApiTypeDeclaration(node) || Node.isVariableDeclaration(node);
}

function referencedNameOf(reference: Node): Node | undefined {
  if (Node.isTypeReference(reference)) return reference.getTypeName();
  if (Node.isExpressionWithTypeArguments(reference)) return reference.getExpression();
  return Node.isTypeQuery(reference) ? reference.getExprName() : undefined;
}

function referencedDeclarations(
  node: Node,
  isRepoSource: (file: SourceFile) => boolean,
): ReferencedDeclaration[] {
  return referencedTypeNodes(node)
    .filter((reference) => !isInsideInternalMember(reference))
    .flatMap((reference) => {
      const symbol = referencedNameOf(reference)?.getSymbol();
      const target = symbol?.getAliasedSymbol() ?? symbol;
      return (target?.getDeclarations() ?? [])
        .filter(isReferencedDeclaration)
        .filter((found) => !isInternalApi(found) && isRepoSource(found.getSourceFile()));
    });
}

function declarationName(node: ReferencedDeclaration): string {
  return node.getName() ?? "default";
}

type EntryApi = ResolvedEntry & { readonly exports: readonly ExportedApi[] };

// A declaration exported by several entry points is documented in the first one.
function documentingFiles(apis: readonly EntryApi[]): ReadonlyMap<Node, string> {
  const documentedIn = new Map<Node, string>();
  for (const api of apis) {
    for (const { node } of api.exports) {
      if (!documentedIn.has(node)) documentedIn.set(node, api.file);
    }
  }
  return documentedIn;
}

function renderEntryFile(api: EntryApi, documentedIn: ReadonlyMap<Node, string>): string {
  const own = api.exports.filter(({ node }) => documentedIn.get(node) === api.file);
  const sections = EXPORT_GROUP_ORDER.flatMap((group) => {
    const lines = own
      .filter((exported) => exported.group === group)
      .flatMap(({ name, node }) => renderApiDeclaration(name, node) ?? []);
    return lines.length === 0 ? [] : [`## ${group}\n\n${codeBlock(lines)}`];
  });
  const elsewhere = api.exports.filter(({ node }) => documentedIn.get(node) !== api.file);
  const ownerOf = (exported: ExportedApi): string => documentedIn.get(exported.node) ?? "";
  for (const owner of [...new Set(elsewhere.map(ownerOf))].sort(compareCodepoint)) {
    const names = elsewhere
      .filter((exported) => ownerOf(exported) === owner)
      .map((exported) => `\`${exported.name}\``);
    sections.push(`Also exported here, documented in \`${owner}\`: ${names.join(", ")}`);
  }
  const body = `# ${api.importPath}\n\nImport from \`${api.importPath}\`. Types used here but not exported by any entry point are in \`${TYPES_FILE}\`.\n\n${sections.join("\n\n")}`;
  return finishFile(api.sourceRel, body);
}

function referencedClosure(
  documentedIn: ReadonlyMap<Node, string>,
  isRepoSource: (file: SourceFile) => boolean,
): ReadonlySet<ReferencedDeclaration> {
  const referenced = new Set<ReferencedDeclaration>();
  const pending: Node[] = [...documentedIn.keys()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    for (const declaration of referencedDeclarations(node, isRepoSource)) {
      if (documentedIn.has(declaration) || referenced.has(declaration)) continue;
      referenced.add(declaration);
      pending.push(declaration);
    }
  }
  return referenced;
}

export function renderApiDocs(repoRoot: string, project: Project): ReadonlyMap<string, string> {
  const realRoot = realpathSync(repoRoot);
  const closureRoots = [
    ...new Set([...API_ENTRIES.map((entry) => entry.packageDir), TYPES_PACKAGE_DIR]),
  ].map((packageDir) => `${realRoot}/${packageDir}/`);
  const isRepoSource = (file: SourceFile): boolean => {
    const path = realFilePath(file);
    return closureRoots.some((root) => path.startsWith(root)) && !path.includes("/node_modules/");
  };
  const entries = API_ENTRIES.map((entry) => resolveEntry(repoRoot, project, entry));
  assertReExportsResolve(entries.map((entry) => entry.sourceFile));
  const apis = entries.map((entry) => ({ ...entry, exports: publicExportsOf(entry.sourceFile) }));
  const documentedIn = documentingFiles(apis);

  const files = new Map(apis.map((api) => [api.file, renderEntryFile(api, documentedIn)]));
  const referenced = referencedClosure(documentedIn, isRepoSource);
  files.set(TYPES_FILE, renderReferencedTypes(realRoot, referenced));
  files.set("api.md", renderApiIndex(apis));
  return files;
}

function renderReferencedTypes(
  realRoot: string,
  referenced: ReadonlySet<ReferencedDeclaration>,
): string {
  const byModule = new Map<string, ReferencedDeclaration[]>();
  for (const declaration of referenced) {
    const moduleRel = relative(realRoot, realFilePath(declaration.getSourceFile()))
      .split(sep)
      .join("/");
    const list = byModule.get(moduleRel) ?? [];
    list.push(declaration);
    byModule.set(moduleRel, list);
  }
  const sections = [...byModule]
    .sort(([left], [right]) => compareCodepoint(left, right))
    .map(([moduleRel, declarations]) => {
      const lines = declarations
        .sort((left, right) => compareCodepoint(declarationName(left), declarationName(right)))
        .flatMap(
          (declaration) => renderApiDeclaration(declarationName(declaration), declaration) ?? [],
        );
      return `## ${moduleRel}\n\n${codeBlock(lines)}`;
    });
  const intro =
    "Types that appear in the signatures of the entry points but are not exported by any of them. Use them to read option shapes; import only what an entry point exports.";
  return finishFile(
    "the API entry points",
    `# Referenced types\n\n${intro}\n\n${sections.join("\n\n")}`,
  );
}

function renderApiIndex(apis: readonly EntryApi[]): string {
  const rows = apis.map((api) => [
    `\`${api.importPath}\``,
    `\`${api.file}\``,
    String(api.exports.length),
  ]);
  const intro = [
    "Public signatures of the entry points an app imports, generated from their sources. Read these instead of `dist/*.d.ts`.",
    "",
    "Format: one line per function or constant, object and options types as property lists (`name?: Type;`), and the first sentence of the doc comment after `//`. Bodies and `@internal` declarations are left out. A type that an entry point uses but does not export is listed in `api/types.md`.",
  ].join("\n");
  return finishFile(
    "package.json exports of the listed entry points",
    `# API reference\n\n${intro}\n\n${table(["Import path", "File", "Exports"], rows)}`,
  );
}
