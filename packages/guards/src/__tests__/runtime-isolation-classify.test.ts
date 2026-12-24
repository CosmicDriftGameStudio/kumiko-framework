// The path-pattern bugs are silent: a regex that doesn't match doesn't throw, it classifies the
// file as `runtime` (the default), and the import-graph check waves through imports that should
// have been blocked.

import { describe, expect, test } from "bun:test";
import { join, relative } from "node:path";
import { Project, type SourceFile } from "ts-morph";
import {
  classify,
  classifyByDirective,
  classifyByPath,
  createDirectiveClassifier,
  findWorkspaceRuntime,
  isClientEntryPath,
  parseDeclaredClientEntries,
  type Runtime,
} from "../runtime-isolation-classify";
import {
  computeClientReachablePaths,
  isValueImport,
  resolveImportTargetPath,
  toEffectivePath,
} from "../runtime-isolation-imports";
import { findRuntimeIsolationViolations } from "../runtime-isolation-violations";
import { memoryProject, useTempDirs } from "./source-fixtures";

const FEATURES = "packages/bundled-features/src";
const SHOWCASE = "samples/showcases/publicstatus";

describe("classifyByPath", () => {
  test.each([
    "packages/framework/src/__tests__/foo.ts",
    "packages/testing/src/helpers/helpers.ts",
    "packages/framework/src/testing.ts",
    "packages/framework/src/foo.test.ts",
    "samples/recipes/x/y.integration.ts",
    "samples/apps/foo.e2e.tsx",
    "packages/renderer/e2e/smoke.spec.ts",
    "e2e/fixtures/login.ts",
    "packages/renderer/e2e/helpers.ts",
    "samples/apps/use-all-bundled/e2e/pages.ts",
    `${FEATURES}/demo/__tests__/a.test.ts`,
  ])("%s is test", (path) => {
    expect(classifyByPath(path)).toBe("test");
  });

  test.each([
    // `(?:^|\/)scripts\/`: the earlier `\/scripts\/` silently missed scripts/foo.ts at depth 0.
    "scripts/check-runtime-isolation.ts",
    "packages/framework/scripts/seed.ts",
    "bin/main.ts",
    `${SHOWCASE}/bin/main.ts`,
    `${SHOWCASE}/drizzle/0001_init.ts`,
    `${SHOWCASE}/drizzle.config.ts`,
    "scripts\\foo.ts",
    `${FEATURES}/demo/scripts/gen.ts`,
  ])("%s is tooling", (path) => {
    expect(classifyByPath(path)).toBe("tooling");
  });

  test.each([
    "packages/locale-de/src/web.ts",
    `${FEATURES}/page-render/web.ts`,
    `${FEATURES}/user-profile/web/index.ts`,
    `${FEATURES}/demo/web/constants.ts`,
    `${FEATURES}/demo/web/dev/a.tsx`,
    "packages/framework/src/auth/roles.ts",
    "packages/framework/src/time/index.ts",
    "packages/framework/src/utils/index.ts",
    "packages/framework/src/engine/types/index.ts",
    "packages/framework/src/errors/index.ts",
    "packages/locale-de/src/strings.ts",
    "packages/locale-es/src/strings.ts",
    "packages/locale-fr/src/strings.ts",
    "packages/locale-it/src/strings.ts",
    "packages/dev-server/src/env-schema.ts",
  ])("%s is client", (path) => {
    expect(classifyByPath(path)).toBe("client");
  });

  test("dev/ of a feature is the dev runtime", () => {
    expect(classifyByPath(`${FEATURES}/demo/dev/seed.ts`)).toBe("dev");
  });

  test.each([
    ["a nested e2e/ inside source", "packages/framework/src/e2e/runner.ts"],
    ["a plain runtime source file under packages/", "packages/framework/src/api/server.ts"],
    ["a sample app shell outside bin/ and scripts/", "samples/recipes/basic-entity/src/feature.ts"],
    ["a file name that merely contains 'scripts'", "packages/framework/scripts-helpers.ts"],
    ["a file deeper inside the drizzle tree", `${SHOWCASE}/drizzle/meta/journal.json`],
    ["'web' without a path segment boundary", "packages/framework/src/webhook/index.ts"],
    ["another package's utils/", "packages/some-other-package/src/utils/index.ts"],
    ["framework's own engine/ (only engine/types/)", "packages/framework/src/engine/index.ts"],
    ["dev-server's other files", "packages/dev-server/src/compose-stacks.ts"],
  ])("%s stays unclassified", (_case, path) => {
    expect(classifyByPath(path)).toBeNull();
  });
});

// Mirrors kumiko-build's discoverClientEntries.
describe("client entries", () => {
  test.each([
    ["src/client.tsx", true],
    ["src/client.ts", true],
    ["src/client-admin.tsx", true],
    ["src/client-public.ts", true],
    ["src/client-features.ts", true],
    ["src/app/client-admin.tsx", false],
    ["src/clientHelpers.ts", false],
    ["src/client-Admin.tsx", false],
  ])("convention: %s is an entry: %p", (path, expected) => {
    expect(isClientEntryPath(path)).toBe(expected);
  });

  test("kumiko.clientEntries and kumiko.clientEntry declare further entries", () => {
    const many = parseDeclaredClientEntries({
      kumiko: { clientEntries: [{ name: "admin", sourceFile: "./src/admin/index.tsx" }] },
    });
    const one = parseDeclaredClientEntries({ kumiko: { clientEntry: "./src/main.tsx" } });
    expect(isClientEntryPath("src/admin/index.tsx", many)).toBe(true);
    expect(isClientEntryPath("src/admin/other.tsx", many)).toBe(false);
    expect(isClientEntryPath("src/main.tsx", one)).toBe(true);
  });

  test.each([{ kumiko: { clientEntries: [42, { sourceFile: 1 }] } }, null])(
    "the malformed manifest %j declares none",
    (manifest) => {
      expect(parseDeclaredClientEntries(manifest).size).toBe(0);
    },
  );
});

describe("import edges", () => {
  // verbatimModuleSyntax strips type-only imports, so they carry no runtime weight.
  test.each([
    ['import { x } from "./target";', true],
    ['import type { X } from "./target";', false],
    ['import { type X } from "./target";', false],
  ])("%s is a value import: %p", (source, expected) => {
    const target = "export type X = number;\nexport const x = 1;";
    const project = memoryProject({ "/repo/target.ts": target, "/repo/src.ts": source });
    const declarations = project.getSourceFileOrThrow("/repo/src.ts").getImportDeclarations();
    expect(declarations.map(isValueImport)).toEqual([expected]);
  });

  test("imports and re-exports resolve to their file, a missing target to undefined", () => {
    const barrel = memoryProject({
      "/repo/src/barrel.ts": `
        import { a } from "./a";
        import { y } from "./missing";
        export { b } from "./b";
      `,
      "/repo/src/a.ts": "export const a = 1;",
      "/repo/src/b.ts": "export const b = 1;",
    }).getSourceFileOrThrow("/repo/src/barrel.ts");
    const edges = [...barrel.getImportDeclarations(), ...barrel.getExportDeclarations()];
    const targets = ["/repo/src/a.ts", undefined, "/repo/src/b.ts"];
    expect(edges.map((edge) => resolveImportTargetPath(edge))).toEqual(targets);
  });
});

const entriesUnder = (root: string) => (source: SourceFile) =>
  isClientEntryPath(relative(root, source.getFilePath()));

describe("computeClientReachablePaths", () => {
  const files = {
    "/repo/src/helper.ts": 'import { deep } from "./deep";\nexport const helper = deep;',
    "/repo/src/deep.ts": "export const deep = 1;\nexport type Deep = number;",
    "/repo/src/unrelated.ts": "export const unrelated = 1;",
    "/repo/src/barrel.ts": `
      export { deep } from "./deep";
      export type { T } from "./t";
      export { type U } from "./u";
    `,
    "/repo/src/t.ts": "export type T = number;",
    "/repo/src/u.ts": "export type U = number;",
  };

  test.each([
    ['import { helper } from "./helper";', ["client.tsx", "deep.ts", "helper.ts"]],
    ['import type { Deep } from "./deep";', ["client.tsx"]],
    ['export * from "./barrel";', ["barrel.ts", "client.tsx", "deep.ts"]],
  ])("the entry %s reaches %j", (entry, expected) => {
    const project = memoryProject({ ...files, "/repo/src/client.tsx": entry });
    const reachable = computeClientReachablePaths(project.getSourceFiles(), entriesUnder("/repo"));
    expect([...reachable].sort()).toEqual(expected.map((name) => `/repo/src/${name}`));
  });

  test("a repo without a client entry stays untouched", () => {
    const sources = memoryProject(files).getSourceFiles();
    expect(computeClientReachablePaths(sources, entriesUnder("/repo")).size).toBe(0);
  });
});

describe("classify", () => {
  const app = "/nonexistent/app";
  const helper = `${app}/src/helper.ts`;
  const testFile = `${app}/src/__tests__/helper.test.ts`;

  test.each<[name: string, file: string, reachable: string[], expected: Runtime]>([
    ["an unclassified file a client entry reaches is client", helper, [helper], "client"],
    ["without reachability it stays the runtime default", helper, [], "runtime"],
    ["a path pattern wins over reachability", testFile, [testFile], "test"],
  ])("%s", (_name, file, reachable, expected) => {
    expect(classify(file, app, new Map(), new Set(reachable))).toBe(expected);
  });

  test("uses the supplied directive classifier", () => {
    const directiveOf = createDirectiveClassifier(() => "// @runtime dev\n");
    expect(classify(helper, app, new Map(), undefined, directiveOf)).toBe("dev");
  });
});

describe("@runtime directive", () => {
  const onLine = (line: number) => `${"export {};\n".repeat(line - 1)}// @runtime client\n`;

  test.each<[name: string, head: string | null, expected: Runtime | null]>([
    ["on line 1", onLine(1), "client"],
    ["on line 9, only the first 8 head lines count", onLine(9), null],
    ["absent", "export {};", null],
    ["in an unreadable file", null, null],
  ])("%s", (_name, head, expected) => {
    expect(classifyByDirective("/x/a.ts", () => head)).toBe(expected);
  });

  test("each file head is read once per classifier, including negative results", () => {
    const reads: string[] = [];
    const newClassifier = () =>
      createDirectiveClassifier((file) => {
        reads.push(file);
        return file.endsWith("marked.ts") ? "// @runtime prod\n" : "export {};";
      });
    const files = ["/x/marked.ts", "/x/marked.ts", "/x/plain.ts", "/x/plain.ts"];
    expect(files.map(newClassifier())).toEqual(["prod", "prod", null, null]);
    expect(reads).toEqual(["/x/marked.ts", "/x/plain.ts"]);
    newClassifier()("/x/plain.ts");
    expect(reads).toHaveLength(3);
  });
});

// Real temp files: the directive and workspace layers read the real filesystem, not ts-morph's
// in-memory one.
describe("on disk", () => {
  const tempDir = useTempDirs();
  const repo = (files: Record<string, string>) => tempDir("kumiko-runtime-isolation-", files);
  const marked = (runtime: string) => JSON.stringify({ name: "pkg", kumiko: { runtime } });

  /** Reports each violation of the listed sources as "file: runtime -> imported runtime". */
  function violationsIn(root: string, paths: string[]): string[] {
    const project = new Project({ skipAddingFilesFromTsConfig: true });
    const files = paths.map((path) => project.addSourceFileAtPath(join(root, path)));
    const reachable = computeClientReachablePaths(files, entriesUnder(root));
    return findRuntimeIsolationViolations(files, root, new Map(), reachable).violations.map(
      ({ file, fileRuntime, importedRuntime }) =>
        `${relative(root, file)}: ${fileRuntime} -> ${importedRuntime}`,
    );
  }

  test.each([
    [
      "a value-import chain from a client entry into a runtime package",
      'import { engineFn } from "../packages/framework/src/engine";\nexport const x = engineFn;\n',
      ["src/index.ts: client -> runtime"],
    ],
    [
      "a re-export on the way counts like an import",
      'export * from "../packages/framework/src/engine";\n',
      ["src/index.ts: client -> runtime"],
    ],
    [
      "the same chain via `import type` is fine",
      'import type { engineFn } from "../packages/framework/src/engine";\nexport type X = typeof engineFn;\n',
      [],
    ],
  ])("%s", (_name, index, expected) => {
    const sources = {
      "src/client.tsx": 'export * from "./index";\n',
      "src/index.ts": index,
      "packages/framework/src/engine.ts": "export const engineFn = () => 1;\n",
    };
    const manifests = {
      "package.json": '{"name":"app"}',
      "packages/framework/package.json": marked("runtime"),
    };
    const root = repo({ ...manifests, ...sources });
    expect(violationsIn(root, Object.keys(sources))).toEqual(expected);
  });

  test.each([
    ["client", ["packages/importer/src/use.ts: client -> prod"]],
    ["runtime", []],
  ])("a %s package importing a prod package: %j", (importer, expected) => {
    const sources = {
      "packages/importer/src/use.ts":
        'import { boot } from "../../server/src/boot";\nexport const x = boot;\n',
      "packages/server/src/boot.ts": "export const boot = 1;\n",
    };
    const root = repo({
      "package.json": '{"name":"repo"}',
      "packages/importer/package.json": marked(importer),
      "packages/server/package.json": marked("prod"),
      ...sources,
    });
    expect(classify(join(root, "packages/server/src/boot.ts"), root, new Map())).toBe("prod");
    expect(violationsIn(root, Object.keys(sources))).toEqual(expected);
  });

  test("a single-package repo keeps its marker in the repo-root package.json", () => {
    const root = repo({ "package.json": marked("client"), "src/a.ts": "export const a = 1;\n" });
    expect(findWorkspaceRuntime(join(root, "src/a.ts"), root, new Map())).toBe("client");
    expect(classify(join(root, "src/a.ts"), root, new Map())).toBe("client");
  });

  test("the nearest package.json decides, an unmarked one hides a marked parent", () => {
    const inner = { "packages/inner/package.json": '{"name":"inner"}' };
    const root = repo({ "package.json": marked("client"), ...inner });
    expect(findWorkspaceRuntime(join(root, "packages/inner/src/a.ts"), root, new Map())).toBeNull();
  });

  test.each([
    ["pkg/dist/a.d.ts", "pkg/src/a.ts"],
    ["pkg/dist/missing.d.ts", "pkg/dist/missing.d.ts"],
    ["pkg/src/a.ts", "pkg/src/a.ts"],
  ])("%s stands for %s, given only pkg/src/a.ts", (path, effective) => {
    const root = repo({ "pkg/src/a.ts": "export const a = 1;\n" });
    expect(toEffectivePath(join(root, path))).toBe(join(root, effective));
  });
});

describe("feature layout: the runtime follows from the path, no marker needed", () => {
  const DEMO = `/repo/${FEATURES}/demo`;
  const noDirective = createDirectiveClassifier(() => null);
  const SERVER_FILES = {
    [`${DEMO}/web/constants.ts`]: "export const DEMO = 'demo';",
    [`${DEMO}/feature.ts`]: "import { DEMO } from './web/constants';\nexport const f = DEMO;",
    [`${DEMO}/handlers.ts`]: "import { f } from './feature';\nexport const h = f;",
  };
  const SCREEN = {
    [`${DEMO}/web/screen.tsx`]: "import { h } from '../handlers';\nexport const s = h;",
  };
  const finding = {
    file: `${DEMO}/web/screen.tsx`,
    fileRuntime: "client",
    importedRuntime: "runtime",
  };

  test.each([
    [
      "a web/ file importing a server-only file is a finding",
      { ...SERVER_FILES, ...SCREEN },
      [finding],
    ],
    ["server code importing a web/ constants file is allowed", SERVER_FILES, []],
  ])("%s", (_name, files, expected) => {
    const sources = memoryProject(files).getSourceFiles();
    const run = findRuntimeIsolationViolations(sources, "/repo", new Map(), new Set(), noDirective);
    expect(run.violations).toMatchObject(expected);
  });

  test("a root file without a marker is server code by default", () => {
    const file = `${DEMO}/constants.ts`;
    expect(classify(file, "/repo", new Map(), undefined, noDirective)).toBe("runtime");
  });
});
