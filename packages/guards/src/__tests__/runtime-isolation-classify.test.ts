// Unit tests for the runtime-isolation classifier's path-pattern table.
//
// These tests exist because the path-pattern bugs are silent — a regex
// that doesn't match doesn't throw, it just classifies the file as
// `runtime` (the default), and the import-graph check waves through
// imports that should have been blocked.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { Project, type SourceFile } from "ts-morph";
import {
  classify,
  classifyByDirective,
  classifyByPath,
  createDirectiveClassifier,
  findWorkspaceRuntime,
  isClientEntryPath,
  parseDeclaredClientEntries,
} from "../runtime-isolation-classify";
import {
  computeClientReachablePaths,
  isValueImport,
  resolveImportTargetPath,
  toEffectivePath,
} from "../runtime-isolation-imports";
import { findRuntimeIsolationViolations } from "../runtime-isolation-violations";

const FEATURES = "packages/bundled-features/src";
const SHOWCASE = "samples/showcases/publicstatus";

describe("classifyByPath — test-runtime patterns", () => {
  test.each<[string, string]>([
    ["__tests__ directory anywhere in the path", "packages/framework/src/__tests__/foo.ts"],
    ["testing/ directory anywhere in the path", "packages/testing/src/helpers/helpers.ts"],
    ["a file literally named testing.ts", "packages/framework/src/testing.ts"],
    ["*.test.ts", "packages/framework/src/foo.test.ts"],
    ["*.integration.ts", "samples/recipes/x/y.integration.ts"],
    ["*.e2e.tsx", "samples/apps/foo.e2e.tsx"],
    ["Playwright *.spec.ts", "packages/renderer/e2e/smoke.spec.ts"],
    ["e2e/ at the repo root", "e2e/fixtures/login.ts"],
    ["e2e/ in a package", "packages/renderer/e2e/helpers.ts"],
    ["e2e/ in a sample", "samples/apps/use-all-bundled/e2e/pages.ts"],
  ])("matches %s", (_pattern, path) => {
    expect(classifyByPath(path)).toBe("test");
  });

  test("a nested e2e/ inside source stays unclassified", () => {
    expect(classifyByPath("packages/framework/src/e2e/runner.ts")).toBeNull();
  });
});

describe("classifyByPath — tooling-runtime patterns", () => {
  test.each<[string, string]>([
    // `(?:^|\/)scripts\/`: the earlier `\/scripts\/` silently missed scripts/foo.ts at depth 0.
    ["scripts/ at the repo root (the historic regression)", "scripts/check-runtime-isolation.ts"],
    ["scripts/ nested inside a workspace", "packages/framework/scripts/seed.ts"],
    ["bin/ at the repo root", "bin/main.ts"],
    ["bin/ nested inside a workspace", `${SHOWCASE}/bin/main.ts`],
    ["a direct child of drizzle/", `${SHOWCASE}/drizzle/0001_init.ts`],
    ["drizzle.config.ts at any depth", `${SHOWCASE}/drizzle.config.ts`],
    ["Windows backslashes after normalizing", "scripts\\foo.ts"],
  ])("matches %s", (_pattern, path) => {
    expect(classifyByPath(path)).toBe("tooling");
  });
});

describe("classifyByPath — non-matches fall through to null", () => {
  test.each<[string, string]>([
    ["a plain runtime source file under packages/", "packages/framework/src/api/server.ts"],
    ["a sample app shell outside bin/ and scripts/", "samples/recipes/basic-entity/src/feature.ts"],
    ["a file name that merely contains 'scripts'", "packages/framework/scripts-helpers.ts"],
    ["a file deeper inside the drizzle tree", `${SHOWCASE}/drizzle/meta/journal.json`],
    ["'web' without a path segment boundary", "packages/framework/src/webhook/index.ts"],
    ["another package's utils/", "packages/some-other-package/src/utils/index.ts"],
    ["framework's own engine/ (only engine/types/)", "packages/framework/src/engine/index.ts"],
    ["dev-server's other files", "packages/dev-server/src/compose-stacks.ts"],
  ])("does not match %s", (_case, path) => {
    expect(classifyByPath(path)).toBeNull();
  });
});

describe("classifyByPath — client-safe carve-outs", () => {
  test.each<[string]>([
    ["packages/locale-de/src/web.ts"],
    [`${FEATURES}/page-render/web.ts`],
    [`${FEATURES}/user-profile/web/index.ts`],
    ["packages/framework/src/auth/roles.ts"],
    ["packages/framework/src/time/index.ts"],
    ["packages/framework/src/utils/index.ts"],
    ["packages/framework/src/engine/types/index.ts"],
    ["packages/framework/src/errors/index.ts"],
    ["packages/locale-de/src/strings.ts"],
    ["packages/locale-es/src/strings.ts"],
    ["packages/locale-fr/src/strings.ts"],
    ["packages/locale-it/src/strings.ts"],
    ["packages/dev-server/src/env-schema.ts"],
  ])("%s is client", (path) => {
    expect(classifyByPath(path)).toBe("client");
  });
});

describe("declared client entries", () => {
  test("a declared kumiko.clientEntries sourceFile counts as a client entry", () => {
    const declared = parseDeclaredClientEntries({
      kumiko: { clientEntries: [{ name: "admin", sourceFile: "./src/admin/index.tsx" }] },
    });
    expect(isClientEntryPath("src/admin/index.tsx", declared)).toBe(true);
    expect(isClientEntryPath("src/admin/other.tsx", declared)).toBe(false);
  });

  test("kumiko.clientEntry is read too, malformed manifests are ignored", () => {
    const declared = parseDeclaredClientEntries({ kumiko: { clientEntry: "./src/main.tsx" } });
    expect(isClientEntryPath("src/main.tsx", declared)).toBe(true);
    const malformed = { kumiko: { clientEntries: [42, { sourceFile: 1 }] } };
    expect(parseDeclaredClientEntries(malformed).size).toBe(0);
    expect(parseDeclaredClientEntries(null).size).toBe(0);
  });
});

describe("isClientEntryPath — mirrors kumiko-build's discoverClientEntries", () => {
  test.each<[string, string, boolean]>([
    ["single-entry convention", "src/client.tsx", true],
    ["single-entry convention", "src/client.ts", true],
    ["multi-entry convention", "src/client-admin.tsx", true],
    ["multi-entry convention", "src/client-public.ts", true],
    ["nested src/ (only the repo-root entry counts)", "src/app/client-admin.tsx", false],
    ["hyphenated suffix", "src/client-features.ts", true],
    ["camelCase suffix", "src/clientHelpers.ts", false],
    ["uppercase suffix (discoverClientEntries requires [a-z])", "src/client-Admin.tsx", false],
  ])("%s: %s → %p", (_rule, path, expected) => {
    expect(isClientEntryPath(path)).toBe(expected);
  });
});

function makeInMemoryProject(files: Record<string, string>): Project {
  const project = new Project({ useInMemoryFileSystem: true, skipAddingFilesFromTsConfig: true });
  for (const [path, source] of Object.entries(files)) {
    project.createSourceFile(path, source);
  }
  return project;
}

const entriesUnder = (root: string) => (sf: SourceFile) =>
  isClientEntryPath(relative(root, sf.getFilePath()));

const reachableFrom = (files: Record<string, string>) =>
  computeClientReachablePaths(makeInMemoryProject(files).getSourceFiles(), entriesUnder("/repo"));

describe("isValueImport", () => {
  test.each<[string, string, string, boolean]>([
    [
      "a plain named import carries runtime weight",
      "export const x = 1;",
      'import { x } from "./target";\nexport const y = x;',
      true,
    ],
    [
      "`import type` is stripped by verbatimModuleSyntax — no runtime weight",
      "export type X = number;",
      'import type { X } from "./target";\nexport const y: X = 1;',
      false,
    ],
    [
      "named imports that are all type-only, with no default/namespace import, carry no weight",
      "export type X = number;\nexport const y = 1;",
      'import { type X } from "./target";\nexport const z: X = 1;',
      false,
    ],
  ])("%s", (_name, target, source, expected) => {
    const project = makeInMemoryProject({ "/repo/target.ts": target, "/repo/src.ts": source });
    const [decl] = project.getSourceFileOrThrow("/repo/src.ts").getImportDeclarations();
    expect(decl && isValueImport(decl)).toBe(expected);
  });
});

describe("resolveImportTargetPath", () => {
  test("resolves imports and re-exports to their file path", () => {
    const project = makeInMemoryProject({
      "/repo/src/barrel.ts":
        'import { a } from "./a";\nexport { b } from "./b";\nexport const x = a;',
      "/repo/src/a.ts": "export const a = 1;",
      "/repo/src/b.ts": "export const b = 1;",
    });
    const barrel = project.getSourceFileOrThrow("/repo/src/barrel.ts");
    const [importDecl] = barrel.getImportDeclarations();
    const [exportDecl] = barrel.getExportDeclarations();
    if (!importDecl || !exportDecl) throw new Error("fixture declarations missing");
    expect(resolveImportTargetPath(importDecl)).toBe("/repo/src/a.ts");
    expect(resolveImportTargetPath(exportDecl)).toBe("/repo/src/b.ts");
  });

  test("an unresolvable specifier yields undefined", () => {
    const project = makeInMemoryProject({ "/repo/src/x.ts": 'import { y } from "./missing";' });
    const [decl] = project.getSourceFileOrThrow("/repo/src/x.ts").getImportDeclarations();
    if (!decl) throw new Error("fixture declaration missing");
    expect(resolveImportTargetPath(decl)).toBeUndefined();
  });
});

describe("computeClientReachablePaths", () => {
  test("follows value-import edges transitively from an entry", () => {
    const reachable = reachableFrom({
      "/repo/src/client.tsx": 'import { helper } from "./helper";\nexport const x = helper;',
      "/repo/src/helper.ts": 'import { deep } from "./deep";\nexport const helper = deep;',
      "/repo/src/deep.ts": "export const deep = 1;",
      "/repo/src/unrelated.ts": "export const unrelated = 1;",
    });
    expect(reachable.has("/repo/src/client.tsx")).toBe(true);
    expect(reachable.has("/repo/src/helper.ts")).toBe(true);
    expect(reachable.has("/repo/src/deep.ts")).toBe(true);
    expect(reachable.has("/repo/src/unrelated.ts")).toBe(false);
  });

  test("does not cross an `import type` edge", () => {
    const reachable = reachableFrom({
      "/repo/src/client.tsx": 'import type { Deep } from "./deep";\nexport const x: Deep = 1;',
      "/repo/src/deep.ts": "export type Deep = number;",
    });
    expect(reachable.has("/repo/src/client.tsx")).toBe(true);
    expect(reachable.has("/repo/src/deep.ts")).toBe(false);
  });

  test("no entries → empty reachable set (repos without a client bundle stay untouched)", () => {
    const reachable = reachableFrom({ "/repo/src/handler.ts": "export const handler = 1;" });
    expect(reachable.size).toBe(0);
  });
});

describe("classify — client-reachability layer", () => {
  const app = "/nonexistent/app";
  const helper = `${app}/src/helper.ts`;
  const testFile = `${app}/src/__tests__/helper.test.ts`;

  test("promotes an otherwise-unclassified reachable file to 'client'", () => {
    expect(classify(helper, app, new Map(), new Set([helper]))).toBe("client");
  });

  test("without reachability, the same file stays the 'runtime' default", () => {
    expect(classify(helper, app, new Map())).toBe("runtime");
  });

  test("a path-pattern match (test/tooling) wins over reachability", () => {
    expect(classify(testFile, app, new Map(), new Set([testFile]))).toBe("test");
  });
});

// Real temp files: classify()'s directive and workspace layers read the real
// filesystem, not ts-morph's in-memory one.
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups) c();
  cleanups.length = 0;
});

// String values are written as-is, objects as JSON.
function tmpRepo(files: Record<string, string | object>): string {
  const root = mkdtempSync(join(tmpdir(), "kumiko-runtime-isolation-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    const text = typeof content === "string" ? content : JSON.stringify(content);
    writeFileSync(join(root, path), text, "utf-8");
  }
  return root;
}

const marked = (name: string, runtime: string) => ({ name, kumiko: { runtime } });

function sourceFilesAt(root: string, paths: string[]): SourceFile[] {
  const project = new Project({ skipAddingFilesFromTsConfig: true });
  return paths.map((path) => project.addSourceFileAtPath(join(root, path)));
}

const ENGINE = "packages/framework/src/engine.ts";

// An app whose client entry reaches into a package marked "runtime" via kumiko.runtime.
function scanApp(sources: Record<string, string>) {
  const root = tmpRepo({
    "package.json": { name: "app" },
    "packages/framework/package.json": marked("framework", "runtime"),
    [ENGINE]: "export const engineFn = () => 1;\n",
    ...sources,
  });
  const files = sourceFilesAt(root, [...Object.keys(sources), ENGINE]);
  const reachable = computeClientReachablePaths(files, entriesUnder(root));
  const { violations } = findRuntimeIsolationViolations(files, root, new Map(), reachable);
  return { root, violations };
}

describe("findRuntimeIsolationViolations — client bundle reaching a server module", () => {
  const viaHelper = (helper: string) =>
    scanApp({
      "src/client.tsx": 'import { helper } from "./helper";\nexport const x = helper;\n',
      "src/helper.ts": helper,
    });

  test("a value-import chain from a client entry into a 'runtime'-marked module is a violation", () => {
    const { root, violations } = viaHelper(
      'import { engineFn } from "../packages/framework/src/engine";\nexport const helper = engineFn;\n',
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.file).toBe(join(root, "src/helper.ts"));
    expect(violations[0]?.fileRuntime).toBe("client");
    expect(violations[0]?.importedRuntime).toBe("runtime");
  });

  test("the same chain via `import type` is not a violation", () => {
    const { violations } = viaHelper(
      'import type { engineFn } from "../packages/framework/src/engine";\nexport type Helper = typeof engineFn;\n',
    );
    expect(violations).toHaveLength(0);
  });
});

describe("findRuntimeIsolationViolations — 'prod' workspace marker", () => {
  const BOOT = "packages/server/src/boot.ts";
  const USE = "packages/importer/src/use.ts";

  function scan(importerRuntime: "client" | "runtime") {
    const root = tmpRepo({
      "package.json": { name: "repo" },
      "packages/importer/package.json": marked("importer", importerRuntime),
      "packages/server/package.json": marked("server", "prod"),
      [BOOT]: "export const boot = 1;\n",
      [USE]: 'import { boot } from "../../server/src/boot";\nexport const x = boot;\n',
    });
    const files = sourceFilesAt(root, [USE, BOOT]);
    return { root, ...findRuntimeIsolationViolations(files, root, new Map()) };
  }

  test("the prod marker is recognized as its own runtime", () => {
    const { root } = scan("runtime");
    expect(classify(join(root, BOOT), root, new Map())).toBe("prod");
  });

  test("client -> prod is a violation", () => {
    const { violations } = scan("client");
    expect(violations).toHaveLength(1);
    expect(violations[0]?.fileRuntime).toBe("client");
    expect(violations[0]?.importedRuntime).toBe("prod");
  });

  test("runtime -> prod is not a violation", () => {
    expect(scan("runtime").violations).toHaveLength(0);
  });
});

describe("directive classification: head read and per-run cache", () => {
  test("reads the directive from the head reader's text", () => {
    expect(classifyByDirective("/x/a.ts", () => "// @runtime client\nexport {};")).toBe("client");
    expect(classifyByDirective("/x/a.ts", () => "export {};")).toBeNull();
    expect(classifyByDirective("/x/a.ts", () => null)).toBeNull();
  });

  test("reads each file head once per classifier, including negative results", () => {
    const reads: string[] = [];
    const directiveOf = createDirectiveClassifier((file) => {
      reads.push(file);
      return file.endsWith("marked.ts") ? "// @runtime prod\n" : "export {};";
    });
    expect(directiveOf("/x/marked.ts")).toBe("prod");
    expect(directiveOf("/x/marked.ts")).toBe("prod");
    expect(directiveOf("/x/plain.ts")).toBeNull();
    expect(directiveOf("/x/plain.ts")).toBeNull();
    expect(reads).toEqual(["/x/marked.ts", "/x/plain.ts"]);
  });

  test("a new classifier does not share the cache of another", () => {
    let reads = 0;
    const reader = () => {
      reads++;
      return "export {};";
    };
    createDirectiveClassifier(reader)("/x/a.ts");
    createDirectiveClassifier(reader)("/x/a.ts");
    expect(reads).toBe(2);
  });

  test("classify uses the supplied directive classifier", () => {
    const directiveOf = createDirectiveClassifier(() => "// @runtime dev\n");
    expect(
      classify("/nonexistent/app/src/a.ts", "/nonexistent/app", new Map(), undefined, directiveOf),
    ).toBe("dev");
  });
});

describe("value re-exports count as runtime edges", () => {
  test("reachability follows `export *` and `export { x } from` but not `export type`", () => {
    const reachable = reachableFrom({
      "/repo/src/client.tsx": 'export * from "./barrel";',
      "/repo/src/barrel.ts":
        'export { a } from "./a";\nexport type { T } from "./t";\nexport { type U } from "./u";',
      "/repo/src/a.ts": "export const a = 1;",
      "/repo/src/t.ts": "export type T = number;",
      "/repo/src/u.ts": "export type U = number;",
    });
    expect(reachable.has("/repo/src/barrel.ts")).toBe(true);
    expect(reachable.has("/repo/src/a.ts")).toBe(true);
    expect(reachable.has("/repo/src/t.ts")).toBe(false);
    expect(reachable.has("/repo/src/u.ts")).toBe(false);
  });

  test("client entry -> barrel -> runtime module is a violation on the re-export line", () => {
    const { root, violations } = scanApp({
      "src/client.tsx": 'export * from "./index";\n',
      "src/index.ts": 'export * from "../packages/framework/src/engine";\n',
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]?.file).toBe(join(root, "src/index.ts"));
    expect(violations[0]?.importedRuntime).toBe("runtime");
  });
});

describe("classifyByDirective — only the first 8 head lines count", () => {
  test("a directive on line 1 is read, one on line 9 is ignored", () => {
    const head = (directiveLine: number) =>
      Array.from({ length: 10 }, (_, i) =>
        i + 1 === directiveLine ? "// @runtime client" : "export {};",
      ).join("\n");
    expect(classifyByDirective("/x/a.ts", () => head(1))).toBe("client");
    expect(classifyByDirective("/x/a.ts", () => head(9))).toBeNull();
  });
});

describe("findWorkspaceRuntime / toEffectivePath", () => {
  test("a single-package repo keeps its marker in the repo-root package.json", () => {
    const root = tmpRepo({
      "package.json": marked("app", "client"),
      "src/a.ts": "export const a = 1;\n",
    });
    expect(findWorkspaceRuntime(join(root, "src/a.ts"), root, new Map())).toBe("client");
    expect(classify(join(root, "src/a.ts"), root, new Map())).toBe("client");
  });

  test("the nearest package.json decides, an unmarked one does not fall through to a marked parent", () => {
    const root = tmpRepo({
      "package.json": marked("repo", "client"),
      "packages/inner/package.json": { name: "inner" },
    });
    expect(findWorkspaceRuntime(join(root, "packages/inner/src/a.ts"), root, new Map())).toBeNull();
  });

  test("a dist .d.ts maps to its src .ts sibling when that exists, otherwise stays", () => {
    const root = tmpRepo({ "pkg/src/a.ts": "export const a = 1;\n" });
    expect(toEffectivePath(join(root, "pkg/dist/a.d.ts"))).toBe(join(root, "pkg/src/a.ts"));
    expect(toEffectivePath(join(root, "pkg/dist/missing.d.ts"))).toBe(
      join(root, "pkg/dist/missing.d.ts"),
    );
    expect(toEffectivePath(join(root, "pkg/src/a.ts"))).toBe(join(root, "pkg/src/a.ts"));
  });
});

describe("feature layout: the runtime follows from the path, no marker needed", () => {
  const FEATURE_FILES = {
    "/repo/packages/bundled-features/package.json": JSON.stringify({
      name: "features",
      kumiko: { runtime: "runtime" },
    }),
    "/repo/packages/bundled-features/src/demo/web/constants.ts": "export const DEMO = 'demo';",
    "/repo/packages/bundled-features/src/demo/feature.ts":
      "import { DEMO } from './web/constants';\nexport const f = DEMO;",
    "/repo/packages/bundled-features/src/demo/handlers.ts":
      "import { f } from './feature';\nexport const h = f;",
    "/repo/packages/bundled-features/src/demo/web/screen.tsx":
      "import { h } from '../handlers';\nexport const s = h;",
  };

  function violationsOf(files: Record<string, string>, root = "/repo") {
    const project = makeInMemoryProject(files);
    const sourceFiles = project.getSourceFiles().filter((sf) => /\.tsx?$/.test(sf.getFilePath()));
    return findRuntimeIsolationViolations(
      sourceFiles,
      root,
      new Map(),
      new Set(),
      createDirectiveClassifier(() => null),
    ).violations;
  }

  test("a web/ file importing a server-only file is a finding", () => {
    const violations = violationsOf(FEATURE_FILES);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.file).toBe("/repo/packages/bundled-features/src/demo/web/screen.tsx");
    expect(violations[0]?.fileRuntime).toBe("client");
    expect(violations[0]?.importedRuntime).toBe("runtime");
  });

  test("server code importing a web/ constants file is allowed", () => {
    const { "/repo/packages/bundled-features/src/demo/web/screen.tsx": _screen, ...serverOnly } =
      FEATURE_FILES;
    expect(violationsOf(serverOnly)).toHaveLength(0);
  });

  test("a root file without a marker is server code by default", () => {
    const rt = classify(
      "/repo/packages/bundled-features/src/demo/constants.ts",
      "/repo",
      new Map(),
      undefined,
      createDirectiveClassifier(() => null),
    );
    expect(rt).toBe("runtime");
    expect(classifyByPath("packages/bundled-features/src/demo/web/constants.ts")).toBe("client");
  });

  test("dev/ is the dev runtime and may import runtime but not the other way round", () => {
    expect(classifyByPath("packages/bundled-features/src/demo/dev/seed.ts")).toBe("dev");
    expect(classifyByPath("packages/bundled-features/src/demo/__tests__/a.test.ts")).toBe("test");
    expect(classifyByPath("packages/bundled-features/src/demo/scripts/gen.ts")).toBe("tooling");
  });

  test("client code under web/dev/ stays client", () => {
    expect(classifyByPath("packages/bundled-features/src/demo/web/dev/a.tsx")).toBe("client");
  });
});
