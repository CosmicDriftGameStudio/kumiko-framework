// The verdicts of the runtime-isolation guard: value imports that cross a
// runtime boundary, inside the repo or into an installed Kumiko package.

import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { type CompilerOptions, Project, type SourceFile } from "ts-morph";
import {
  COMPAT,
  classify,
  classifyByPath,
  createDirectiveClassifier,
  type DirectiveClassifier,
  declaredRuntime,
  type Runtime,
} from "./runtime-isolation-classify";
import {
  isInstalledOrBuiltPath,
  type ValueModuleEdge,
  valueModuleEdges,
} from "./runtime-isolation-imports";

type KumikoPackage = {
  readonly root: string;
  readonly name: string;
  readonly runtime: Runtime;
  /** `repository.directory`: maps a package file onto the repo path the PATH_RULES are written against. */
  readonly repoDirectory: string;
  readonly exports: unknown;
};

function readKumikoPackage(dir: string): KumikoPackage | null {
  try {
    const pkg: unknown = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    if (!isPlainObject(pkg) || typeof pkg["name"] !== "string") return null;
    const runtime = declaredRuntime(pkg);
    if (!runtime) return null;
    const repository = pkg["repository"];
    const directory = isPlainObject(repository) ? repository["directory"] : undefined;
    return {
      root: dir,
      name: pkg["name"],
      runtime,
      repoDirectory: typeof directory === "string" ? directory : "",
      exports: pkg["exports"],
    };
  } catch {
    return null;
  }
}

export type ServerEntryImport = {
  readonly file: string;
  readonly line: number;
  readonly importedSpec: string;
  readonly importedRuntime: Runtime;
  /** Where to import from instead, or why no client-safe entry fits. */
  readonly replacement: string;
};

type ClientEntry = { readonly specifier: string; readonly file: string };

function classifyInPackage(
  pkg: KumikoPackage,
  filePath: string,
  directiveOf: DirectiveClassifier,
): Runtime {
  // The npm tarball ships only the compiled dist/; the rules are written against src/.
  const inPackage = path
    .relative(pkg.root, filePath)
    .split(path.sep)
    .join("/")
    .replace(/^dist\//, "src/")
    .replace(/\.(?:d\.ts|js)$/, ".ts");
  return (
    directiveOf(filePath) ??
    classifyByPath(path.posix.join(pkg.repoDirectory, inPackage)) ??
    pkg.runtime
  );
}

function listClientEntries(pkg: KumikoPackage, directiveOf: DirectiveClassifier): ClientEntry[] {
  if (!isPlainObject(pkg.exports)) return [];
  return Object.entries(pkg.exports).flatMap(([subpath, target]) => {
    const relFile = isPlainObject(target)
      ? (target["types"] ?? target["default"] ?? target["import"])
      : target;
    if (typeof relFile !== "string" || !/\.tsx?$/.test(relFile)) return [];
    const file = path.join(pkg.root, relFile);
    if (classifyInPackage(pkg, file, directiveOf) !== "client") return [];
    const specifier = subpath === "." ? pkg.name : `${pkg.name}/${subpath.replace(/^\.\//, "")}`;
    return [{ specifier, file }];
  });
}

// Own small project: only reached when a violation is already found, and
// it binds just the client entry's closure, never the scanned repo.
function createExportNameReader(compilerOptions: CompilerOptions) {
  const namesByFile = new Map<string, ReadonlySet<string>>();
  let project: Project | undefined;
  return (file: string): ReadonlySet<string> => {
    const cached = namesByFile.get(file);
    if (cached) return cached;
    project ??= new Project({ compilerOptions, skipAddingFilesFromTsConfig: true });
    let names: ReadonlySet<string> = new Set();
    try {
      const sf = project.getSourceFile(file) ?? project.addSourceFileAtPath(file);
      names = new Set(sf.getExportedDeclarations().keys());
    } catch {
      // Unreadable entry: it just cannot be suggested.
    }
    namesByFile.set(file, names);
    return names;
  };
}

function replacementFor(
  packageName: string,
  entries: readonly ClientEntry[],
  names: readonly string[],
  exportNamesOf: (file: string) => ReadonlySet<string>,
): string {
  if (entries.length === 0) {
    return `${packageName} has no client-safe entry; keep this import in server-only code.`;
  }
  const nameable = names.length > 0 && !names.includes("*");
  const match = nameable
    ? entries.find((entry) => names.every((name) => exportNamesOf(entry.file).has(name)))
    : undefined;
  if (match) return `import ${names.join(", ")} from "${match.specifier}" instead.`;
  const what = nameable ? names.join(", ") : "this import";
  return `${what} is not exported by the client-safe entries of ${packageName}: ${entries.map((e) => e.specifier).join(", ")}; keep it in server-only code.`;
}

/**
 * Judges import targets inside installed (or symlinked) Kumiko packages, which
 * the in-repo classification never sees. The package's own markers decide:
 * directive, the PATH_RULES applied to the file's path in its source repo
 * (`repository.directory`), then `kumiko.runtime`. Its client-safe entry points
 * are the `exports` whose target classifies "client" by the same rules, so
 * there is no second list to keep in sync. Packages without a `kumiko.runtime`
 * marker (third-party code) are not judged.
 */
export function createKumikoPackageClassifier(
  compilerOptions: CompilerOptions,
  directiveOf: DirectiveClassifier,
) {
  const packageByDir = new Map<string, KumikoPackage | null>();
  const clientEntriesByRoot = new Map<string, readonly ClientEntry[]>();
  const exportNamesOf = createExportNameReader(compilerOptions);

  function packageOf(filePath: string): KumikoPackage | null {
    for (let dir = path.dirname(filePath); ; dir = path.dirname(dir)) {
      const cached = packageByDir.get(dir);
      if (cached !== undefined) return cached;
      if (existsSync(path.join(dir, "package.json"))) {
        const pkg = readKumikoPackage(dir);
        packageByDir.set(dir, pkg);
        return pkg;
      }
      if (path.dirname(dir) === dir) return null;
    }
  }

  function clientEntriesOf(pkg: KumikoPackage): readonly ClientEntry[] {
    const entries = clientEntriesByRoot.get(pkg.root) ?? listClientEntries(pkg, directiveOf);
    clientEntriesByRoot.set(pkg.root, entries);
    return entries;
  }

  /** Non-client runtime plus replacement hint when `targetPath` is a server file of a Kumiko package. */
  return function judge(
    targetPath: string,
    names: readonly string[],
  ): { readonly runtime: Runtime; readonly replacement: string } | undefined {
    const pkg = packageOf(targetPath);
    if (!pkg) return undefined;
    const runtime = classifyInPackage(pkg, targetPath, directiveOf);
    if (COMPAT.client.has(runtime)) return undefined;
    const replacement = replacementFor(pkg.name, clientEntriesOf(pkg), names, exportNamesOf);
    return { runtime, replacement };
  };
}

export type Violation = {
  readonly file: string;
  readonly line: number;
  readonly fileRuntime: Runtime;
  readonly importedSpec: string;
  readonly importedFile: string;
  readonly importedRuntime: Runtime;
};

/**
 * The direct-edge half of the guard: classify every scanned file, then flag
 * every value-import whose target runtime the source runtime isn't allowed
 * to depend on (`COMPAT`). `clientReachable` (from `computeClientReachablePaths`)
 * is threaded through so a file pulled into a browser bundle gets judged as
 * "client" even without its own directive/path/workspace marker.
 */
export function findRuntimeIsolationViolations(
  sourceFiles: readonly SourceFile[],
  repoRoot: string,
  workspaceCache: Map<string, Runtime | null>,
  clientReachable: ReadonlySet<string> = new Set(),
  directiveOf: DirectiveClassifier = createDirectiveClassifier(),
): {
  readonly violations: readonly Violation[];
  readonly stats: Record<Runtime, number>;
  /** Import targets (or scanned files) that resolved outside the repo root. */
  readonly outsideRoot: readonly string[];
  /** Client code importing a server entry point of an installed Kumiko package; never baselined. */
  readonly serverEntryImports: readonly ServerEntryImport[];
} {
  const violations: Violation[] = [];
  const serverEntryImports: ServerEntryImport[] = [];
  let judgeKumikoPackage: ReturnType<typeof createKumikoPackageClassifier> | undefined;
  const outsideRoot = new Set<string>();
  const stats: Record<Runtime, number> = {
    runtime: 0,
    client: 0,
    prod: 0,
    dev: 0,
    tooling: 0,
    test: 0,
  };
  const withinRoot = (fp: string) => fp === repoRoot || fp.startsWith(`${repoRoot}/`);

  function noteServerEntryImport(sf: SourceFile, edge: ValueModuleEdge): void {
    judgeKumikoPackage ??= createKumikoPackageClassifier(
      sf.getProject().getCompilerOptions(),
      directiveOf,
    );
    const serverEntry = judgeKumikoPackage(edge.targetPath, edge.names);
    if (serverEntry) {
      serverEntryImports.push({
        file: sf.getFilePath(),
        line: edge.line,
        importedSpec: edge.spec,
        importedRuntime: serverEntry.runtime,
        replacement: serverEntry.replacement,
      });
    }
  }

  for (const sf of sourceFiles) {
    const fp = sf.getFilePath();
    if (isInstalledOrBuiltPath(fp)) continue;
    if (!withinRoot(fp)) {
      outsideRoot.add(fp);
      continue;
    }
    const fileRt = classify(fp, repoRoot, workspaceCache, clientReachable, directiveOf);
    stats[fileRt]++;

    for (const edge of valueModuleEdges(sf)) {
      const { spec, targetPath, line } = edge;
      const installed = targetPath.includes("/node_modules/");
      const outsideRepoSource = installed || !withinRoot(targetPath);
      if (fileRt === "client" && outsideRepoSource) noteServerEntryImport(sf, edge);
      if (installed) continue;
      if (!withinRoot(targetPath)) {
        outsideRoot.add(targetPath);
        continue;
      }
      const targetRt = classify(targetPath, repoRoot, workspaceCache, clientReachable);

      if (!COMPAT[fileRt].has(targetRt)) {
        violations.push({
          file: fp,
          line,
          fileRuntime: fileRt,
          importedSpec: spec,
          importedFile: targetPath,
          importedRuntime: targetRt,
        });
      }
    }
  }

  return { violations, stats, outsideRoot: [...outsideRoot], serverEntryImports };
}
