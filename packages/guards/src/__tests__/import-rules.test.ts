import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Project, ts } from "ts-morph";
import { guard as crossFeatureImports } from "../guard-cross-feature-imports";
import { featureCycleFindings } from "../guard-feature-import-cycles";
import { guard as importExtensions } from "../guard-import-extensions";
import { guard as internalSubpathImports } from "../guard-internal-subpath-imports";
import { guard as seedRuntimeImports } from "../guard-seed-runtime-imports";
import { messagesOf, rootOf, violationsOf } from "./_rule-stage";

describe("Internal-Subpath-Imports Guard", () => {
  const roots = [rootOf("framework", "/fx/fw"), rootOf("app", "/fx/app")];
  const APP = "/fx/app/src/a.ts";
  const FW = "/fx/fw/packages/x/src/a.ts";
  const INTERNAL = "@cosmicdrift/kumiko-framework/internal/row-level-security";
  const HELPERS = "@cosmicdrift/kumiko-testing/helpers";
  const PUBLIC_DB = "@cosmicdrift/kumiko-framework/db";
  const SCOPE_IMPORT = `import { runInSystemRowLevelSecurityScope, systemScopedRunner } from "${PUBLIC_DB}";\n`;
  const DB_IMPORT = `import { createTenantDb } from "${PUBLIC_DB}";\n`;
  const NAMESPACE = `import * as k from "${INTERNAL}";\n`;
  const TEST_SCOPE = `import { runInSystemRowLevelSecurityScope } from "${HELPERS}";\nrunInSystemRowLevelSecurityScope("seed", () => 1);`;
  const TEST_DB = `import { createTenantDb } from "${HELPERS}";\ncreateTenantDb({ db, tenantId, mode: "system", reason: "seed" });`;

  /** The `[tag]` of every finding in one file. */
  const tagsIn = (file: string, source: string) =>
    messagesOf(internalSubpathImports, { [file]: source }, roots).map(
      (message) => /^\[[^\]]+\]/.exec(message)?.[0],
    );

  test.each([
    `import { x } from "${INTERNAL}";\nvoid x;`,
    `export { y } from "${INTERNAL}";`,
    `export const z = import("${INTERNAL}");`,
    `const m = require("${INTERNAL}");\nvoid m;`,
    `export const z = (n: string) => import(\`${INTERNAL}\${n}\`);`,
    `import m = require("${INTERNAL}");\nvoid m;`,
  ])("an internal subpath is off limits in a consumer repo: %s", (source) => {
    const [violation, ...others] = violationsOf(internalSubpathImports, { [APP]: source }, roots);
    expect(others).toEqual([]);
    expect(violation?.file).toBe("src/a.ts");
    expect(violation?.message).toContain("[internal-import]");
  });

  test.each([
    [APP, TEST_SCOPE, 1],
    [FW, TEST_SCOPE, 1],
    [APP, TEST_DB, 1],
    [APP, `export * from "${HELPERS}";`, 1],
    [APP, `export * as helpers from "${HELPERS}";`, 1],
    [
      APP,
      `import * as h from "${HELPERS}";\nh.runInRowLevelSecurityScope(h.tenantRowLevelSecurityScope("t"), () => 1);`,
      2,
    ],
  ])("a test-only scope helper in production file %s is flagged: %s", (file, source, count) => {
    expect(tagsIn(file, source)).toEqual(Array(count).fill("[test-only-scope]"));
  });

  test.each([
    "runInSystemRowLevelSecurityScope(() => 1);",
    'runInSystemRowLevelSecurityScope("  ", () => 1);',
    'const r = "x"; runInSystemRowLevelSecurityScope(r, () => 1);',
    "runInSystemRowLevelSecurityScope(`why \x24{1}`, () => 1);",
    "systemScopedRunner({});",
    'systemScopedRunner({}, "");',
  ])("a system scope needs a literal reason: %s", (call) => {
    expect(tagsIn(FW, `${SCOPE_IMPORT}${call}`)).toStrictEqual(["[system-scope-reason]"]);
  });

  test.each([
    'createTenantDb({ db, tenantId, mode: "system" });',
    'createTenantDb({ db, tenantId, mode: "system", reason: "" });',
    'createTenantDb({ db, tenantId, mode: "system", reason: why });',
    'createTenantDb({ db, tenantId, mode: "system", reason });',
    'createTenantDb({ db, tenantId, mode: "system", reason: `why \x24{x}` });',
  ])("a system tenant db needs a literal reason: %s", (call) => {
    expect(tagsIn(FW, `${DB_IMPORT}${call}`)).toStrictEqual(["[tenant-db-system-reason]"]);
  });

  test("an alias, a namespace or a unicode escape does not evade the reason check", () => {
    const alias = `import { runInSystemRowLevelSecurityScope as enter } from "${PUBLIC_DB}";\nenter(() => 1);`;
    const property = `${NAMESPACE}k.runInSystemRowLevelSecurityScope(() => 1);\nconst why = "r";\nk.systemScopedRunner({}, why);`;
    const escaped =
      'import * as k from "x";\nk.\\u0063reateTenantDb({ db, mode: "system" });\nk.\\u0073ystemScopedRunner({}, why);';
    expect(tagsIn(FW, alias)).toStrictEqual(["[system-scope-reason]"]);
    expect(tagsIn(FW, property)).toStrictEqual(["[system-scope-reason]", "[system-scope-reason]"]);
    expect(tagsIn(FW, escaped).sort()).toStrictEqual([
      "[system-scope-reason]",
      "[tenant-db-system-reason]",
    ]);
  });

  test.each([
    [
      "the framework repo itself",
      "/fx/fw/packages/server-runtime/src/a.ts",
      `import { x } from "${INTERNAL}";\nvoid x;`,
    ],
    ["public subpaths", APP, `import { x } from "${PUBLIC_DB}";\nvoid x;`],
    ["scope helpers under __tests__", "/fx/app/src/__tests__/a.ts", TEST_SCOPE],
    ["scope helpers in a .test.ts", "/fx/app/src/a.test.ts", TEST_SCOPE],
    ["scope helpers in an integration test", "/fx/app/src/a.integration.test.ts", TEST_SCOPE],
    ["the full createTenantDb in a test", "/fx/app/src/__tests__/a.ts", TEST_DB],
    ["the tenant-only createTenantDb", APP, `${DB_IMPORT}createTenantDb({ db, tenantId });`],
    ["other testing helpers", APP, `import { waitFor } from "${HELPERS}";\nvoid waitFor;`],
    [
      "a namespace of testing helpers in a test",
      "/fx/app/src/__tests__/a.test.ts",
      `import * as h from "${HELPERS}";\nh.tenantRowLevelSecurityScope("t");`,
    ],
    [
      "export * from testing helpers in a test",
      "/fx/app/src/__tests__/a.test.ts",
      `export * from "${HELPERS}";`,
    ],
    [
      "literal scope reasons",
      FW,
      `${SCOPE_IMPORT}runInSystemRowLevelSecurityScope("sweeps all tenants", () => 1);\nsystemScopedRunner({}, "sweeps all tenants");`,
    ],
    [
      "a property-access call with a literal reason",
      FW,
      `${NAMESPACE}k.runInSystemRowLevelSecurityScope("seed all tenants", () => 1);`,
    ],
    [
      "a literal system reason and tenant mode without one",
      FW,
      `${DB_IMPORT}createTenantDb({ db, tenantId, mode: "system", reason: "sweeps all tenants" });
createTenantDb({ db, tenantId, mode: "tenant" });
createTenantDb({ db, tenantId });`,
    ],
    [
      "forwarding a reason in the allowlisted tenant-db.ts",
      "/fx/fw/packages/framework/src/db/tenant-db.ts",
      `${DB_IMPORT}createTenantDb({ db, tenantId, mode: "system", reason });`,
    ],
  ])("allows %s", (_name, file, source) => {
    expect(tagsIn(file, source)).toStrictEqual([]);
  });
});

describe("Cross-Feature-Import Guard", () => {
  // The guard reads feature boundaries relative to process.cwd(); a bare in-memory path is
  // anchored at "/" and would never match them.
  const inFeature = (file: string) => join(process.cwd(), "packages/bundled-features/src", file);
  const messages = (source: string) =>
    messagesOf(crossFeatureImports, {
      [inFeature("b/index.ts")]: "export const barrel = 1;",
      [inFeature("b/contract.ts")]: "export type Contract = { id: string };",
      [inFeature("b/server-contract.ts")]: 'export { entity } from "./schema/entity";',
      [inFeature("b/schema/entity.ts")]: 'export const entity = { name: "b" };',
      [inFeature("b/feature.ts")]: 'export const feature = { name: "b" };',
      [inFeature("b/lib/sync.ts")]: "export function sync() {}",
      [inFeature("a/helper.ts")]: "export const helper = 1;",
      [inFeature("a/feature.ts")]: source,
    });

  test.each([
    'import { barrel } from "../b";\nexport const a = barrel;',
    'import type { Contract } from "../b/contract";\nexport const a: Contract | undefined = undefined;',
    'import { entity } from "../b/server-contract";\nexport const a = entity;',
    'import { entity } from "../b/schema/entity";\nexport const a = entity;',
    `// kumiko-lint-ignore raw-sql,cross-feature-import shared bootstrap
import { feature } from "../b/feature";
export const a = feature;`,
    'import { helper } from "./helper";\nexport const a = helper;',
    'import { z } from "zod";\nexport const a = z;',
    'export { barrel } from "../b";\nexport type { Contract } from "../b/contract";',
    `// kumiko-lint-ignore cross-feature-import re-export kept for the public api
export { sync } from "../b/lib/sync";`,
    "const x = 1; export { x };",
  ])("allows the public surface, the own feature and the ignore tag: %s", (source) => {
    expect(messages(source)).toEqual([]);
  });

  test.each([
    ['import { feature } from "../b/feature";\nexport const a = feature;', "../b/feature"],
    ['import { sync } from "../b/lib/sync";\nexport const a = sync;', "../b/lib/sync"],
    ['export { sync } from "../b/lib/sync";', 'feature "a" → "b" (../b/lib/sync)'],
    ['export * from "../b/feature";', "../b/feature"],
  ])("blocks %s", (source, needle) => {
    expect(messages(source)).toEqual([expect.stringContaining(needle)]);
  });
});

describe("Feature Import Cycles guard", () => {
  const A = "/repo/src/features/a/x.ts";
  const B = "/repo/src/features/b/y.ts";
  const C = "/repo/src/features/c/z.ts";
  const A_USES_B = `import { v } from "../b/y.ts";\nexport const u = v;\nexport type T = number;\n`;

  function findingsFor(files: Record<string, string>): Record<string, number> {
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: {
        allowImportingTsExtensions: true,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
      },
    });
    const sources = Object.entries(files).map(([file, text]) =>
      project.createSourceFile(file, text),
    );
    const featureOf = (file: string) => /^\/repo\/src\/features\/([^/]+)\//.exec(file)?.[1] ?? null;
    return featureCycleFindings(sources, featureOf);
  }

  test.each(
    Object.entries({
      "a runtime import": `import { u } from "../a/x.ts";\nexport const v = u;\n`,
      "a re-export": `export { u as v } from "../a/x.ts";\n`,
    }),
  )("%s back closes the cycle and counts both sides", (_name, wayBack) => {
    expect(findingsFor({ [A]: A_USES_B, [B]: wayBack })).toEqual({ [A]: 1, [B]: 1 });
  });

  test("a three-feature cycle counts every file", () => {
    const counts = findingsFor({
      [A]: `import { b } from "../b/y.ts";\nexport const a = b;\n`,
      [B]: `import { c } from "../c/z.ts";\nexport const b = c;\n`,
      [C]: `import { a } from "../a/x.ts";\nexport const c = a;\n`,
    });
    expect(counts).toEqual({ [A]: 1, [B]: 1, [C]: 1 });
  });

  test.each(
    Object.entries({
      "no way back": `export const v = 1;\n`,
      "a type-only import": `import type { T } from "../a/x.ts";\nexport const v: T = 1;\n`,
      "an inline type import": `import { type T } from "../a/x.ts";\nexport const v: T = 1;\n`,
      "a dynamic import": `export const v = async () => import("../a/x.ts");\n`,
      "a marked import": `// kumiko-lint-ignore feature-import-cycles cycle broken in next refactor
import { u } from "../a/x.ts";
export const v = u;
`,
    }),
  )("%s, also with tests importing the other feature, is no cycle", (_name, wayBack) => {
    const counts = findingsFor({
      [A]: A_USES_B,
      [B]: wayBack,
      "/repo/src/features/b/__tests__/y.test.ts": `import { u } from "../../a/x.ts";\nexport const seen = u;\n`,
      "/repo/src/features/b/y.integration.ts": `import { u } from "../a/x.ts";\nexport const seen = u;\n`,
    });
    expect(counts).toEqual({});
  });
});

describe("Import-Extensions Guard", () => {
  const FEATURE = "packages/demo/src/feature.ts";
  const SIBLINGS = {
    "packages/demo/src/a.ts": "export const a = 1;",
    "packages/demo/b.ts": "export type B = 1;",
    "packages/demo/src/c.tsx": "export const c = 1;",
    "packages/demo/src/d.tsx": "export const d = 1;",
    "packages/demo/src/e.ts": "export const e = 1;",
    "packages/demo/src/generated/routes.js": "export const routes = [];",
    "packages/demo/src/view.js": "",
  };

  test("flags .js and .jsx specifiers of a source sibling in every import form", () => {
    const source = `import { a } from "./a.js";
import type { B } from "../b.js";
export { c } from "./c.js";
export * from "./d.jsx";
const e = await import("./e.js");
type A = typeof import("./a.js");
mock.module("./a.js", () => ({}));
const m = await import(\`./a.js\`);`;
    const violations = violationsOf(importExtensions, { ...SIBLINGS, [FEATURE]: source });
    expect(violations.map((violation) => violation.line).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(violations[0]?.message).toContain("import-extensions");
  });

  test("accepts source extensions, packages, built files and real JS without a source sibling", () => {
    const source = `import { a } from "./a.ts";
import { b } from "./b.tsx";
import { c } from "./c";
import { d } from "pkg/dist/d.js";
import data from "./data.json";
import { cli } from "../dist/release/cli.js";
export * from "./dist/index.js";
const note = "./not-an-import.js";
type A = typeof import("./a.ts");
mock.module("./a.ts", () => ({}));
import { routes } from "./generated/routes.js";
import "./view.jsx";`;
    const files = {
      ...SIBLINGS,
      [FEATURE]: source,
      "packages/demo/src/types.d.ts": `export * from "./a.js";`,
      "packages/demo/src/__tests__/fixtures/old.input.ts": `import { a } from "./a.js";`,
    };
    expect(violationsOf(importExtensions, files)).toEqual([]);
  });
});

describe("seed-runtime-imports guard", () => {
  const RUNTIME_IMPORT = 'import { x } from "@cosmicdrift/kumiko-framework/engine";';
  const messages = (code: string, file = "/repo/seeds/demo.ts") =>
    messagesOf(seedRuntimeImports, { [file]: code }, [rootOf("app", "/repo")]);

  test.each([
    [RUNTIME_IMPORT, "runtime import of"],
    ['import { y } from "../src/y";', "leaves seeds/"],
    ['export const load = () => import("@cosmicdrift/kumiko-framework/db");', "runtime import of"],
    ['export { z } from "../src/z";', "leaves seeds/"],
  ])("flags %s", (code, expected) => {
    expect(messages(code)).toEqual([expect.stringContaining(expected)]);
  });

  test("allows type imports, seed helpers, node modules and files outside seeds/", () => {
    const allowed = `import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { type EntityId } from "@cosmicdrift/kumiko-framework/engine";
import { h } from "./_helpers";
import { readFileSync } from "node:fs";`;
    expect(messages(allowed)).toEqual([]);
    expect(messages(RUNTIME_IMPORT, "/repo/src/x.ts")).toEqual([]);
  });
});
