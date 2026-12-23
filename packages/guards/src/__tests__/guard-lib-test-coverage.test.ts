import { describe, expect, test } from "bun:test";
import { Project } from "ts-morph";
import { guard } from "../guard-lib-test-coverage";

function sourcesOf(fileset: Record<string, string>) {
  const project = new Project({ useInMemoryFileSystem: true });
  for (const [path, source] of Object.entries(fileset)) {
    project.createSourceFile(path, source);
  }
  return guard.run(project.getSourceFiles()).violations;
}

const run = (fileset: Record<string, string>) => sourcesOf(fileset).map((v) => v.message);

const LIB = "/src/features/demo/lib/calc.ts";
const TEST = "/src/features/demo/lib/__tests__/calc.test.ts";
const NO_TEST = [expect.stringContaining("No test imports this lib module")];
const DUMMY = `test("x", () => {});`;
const ADD_FEES = "export function addFees(base: number): number { return base * 1.02; }";
const uses = (name: string, from = "../calc") => `import { ${name} } from "${from}";\n${name}(1);`;
const LOAD_ROWS = "export async function loadRows(db: unknown): Promise<unknown[]> { return []; }";
const LOAD_ONE = "export async function loadOne(db: unknown): Promise<unknown> { return null; }";
const MAP_ROW = "export function mapRow(row: unknown): unknown { return row; }";
const TAG = "// kumiko-lint-ignore lib-test-coverage integration-covered";
const FILE_TAG = "// kumiko-lint-ignore-file lib-test-coverage integration-covered";
const VIA_SHARE = `${TAG} via public-share.integration.test.ts`;
const SHARE_TEST = "/src/__tests__/public-share.integration.test.ts";
const ROWS_TEST = "/src/__tests__/rows.integration.test.ts";

describe("guard-lib-test-coverage — verlangt Test + namentliche Referenz", () => {
  test.each<[string, Record<string, string>]>([
    [
      "exported function with a linked, referencing test",
      { [LIB]: ADD_FEES, [TEST]: uses("addFees") },
    ],
    [
      "test imports the lib via a NodeNext .js specifier",
      { [LIB]: ADD_FEES, [TEST]: uses("addFees", "../calc.js") },
    ],
    [
      "test one level above lib/ (features/<x>/__tests__ → ../lib/calc)",
      {
        [LIB]: "export function markdownPlainTextLength(md: string): number { return md.length; }",
        "/src/features/demo/__tests__/intro.test.ts": uses(
          "markdownPlainTextLength",
          "../lib/calc",
        ),
      },
    ],
    [
      "fixture under __tests__ itself is not a lib source",
      { "/src/lib/__tests__/fixtures.ts": "export function makeSample(): number { return 1; }" },
    ],
  ])("%s → green", (_case, files) => {
    expect(run(files)).toHaveLength(0);
  });

  test.each<[string, Record<string, string>]>([
    ["exported function without any test", { [LIB]: ADD_FEES }],
    [
      "tsx lib without a test",
      { "/src/lib/foo.tsx": "export function renderFoo(): number { return 1; }" },
    ],
    [
      "test imports another module (not linked)",
      { [LIB]: ADD_FEES, [TEST]: uses("addFees", "../other") },
    ],
    [
      "fixture under __tests__ without a .test suffix does not replace a test",
      {
        "/src/lib/calc.ts": ADD_FEES,
        "/src/lib/__tests__/fixtures.ts": `import { addFees } from "../calc";\nexport const sample = addFees(1);`,
      },
    ],
  ])("%s → file violation", (_case, files) => {
    expect(run(files)).toEqual(NO_TEST);
  });

  test.each<[string, string, string, string]>([
    [
      "linked test, but function not referenced",
      `${ADD_FEES}\nexport function subFees(base: number): number { return base; }`,
      uses("addFees"),
      '"subFees"',
    ],
    [
      "arrow-fn export without a reference",
      "export const addFees = (b: number): number => b * 1.02;",
      uses("other"),
      '"addFees"',
    ],
    [
      "named import unused in the test body does NOT count as a reference",
      ADD_FEES,
      `import { addFees } from "../calc";\ntest("unrelated", () => { expect(1).toBe(1); });`,
      '"addFees"',
    ],
  ])("%s → function violation", (_case, lib, testSource, named) => {
    expect(run({ [LIB]: lib, [TEST]: testSource })).toEqual([expect.stringContaining(named)]);
  });

  test("scan scope includes .tsx and nested lib levels", () => {
    const within = guard.scan.scope === "source" ? (guard.scan.within ?? []) : [];
    const matches = (p: string) => within.some((g) => new Bun.Glob(g).match(p));
    expect(matches("lib/foo.tsx")).toBe(true);
    expect(matches("features/a/lib/deep/foo.ts")).toBe(true);
    expect(matches("app/screens/lib/foo.tsx")).toBe(true);
    expect(matches("features/a/views/foo.ts")).toBe(false);
  });
});

describe("guard-lib-test-coverage — Ausnahmen", () => {
  test.each<[string, Record<string, string>]>([
    [
      "file without an exported function (type/constant only)",
      {
        "/src/lib/finance-colors.ts": `export const FINANCE_COLOR = { debt: "var(--x)" } as const;\nexport type FinanceRole = keyof typeof FINANCE_COLOR;`,
      },
    ],
    [
      "ignore tag on IO-Loader excludes the function",
      { [LIB]: `${VIA_SHARE}\n${LOAD_ROWS}`, [SHARE_TEST]: DUMMY },
    ],
    [
      // hasIgnoreTag runs against the VariableDeclaration line, not just FunctionDeclaration.
      "ignore tag on an arrow-const export excludes the function",
      {
        [LIB]: `${VIA_SHARE}\nexport const loadRows = async (db: unknown): Promise<unknown[]> => { return []; };`,
        [SHARE_TEST]: DUMMY,
      },
    ],
    [
      "all functions are ignore-tagged → file needs no test",
      {
        [LIB]: [
          `${TAG} via src/__tests__/rows.integration.test.ts`,
          LOAD_ROWS,
          `${TAG} via src/__tests__/rows.integration.test.ts`,
          LOAD_ONE,
        ].join("\n"),
        [ROWS_TEST]: DUMMY,
      },
    ],
    [
      "test files themselves are not checked as lib sources",
      { "/src/lib/__tests__/x.test.ts": "export function helper(): number { return 1; }" },
    ],
    [
      "file-wide pragma with an existing test exempts every untested export",
      {
        [LIB]: `${FILE_TAG} via rows.integration.test.ts\n${LOAD_ROWS}\n${MAP_ROW}`,
        [ROWS_TEST]: DUMMY,
      },
    ],
    [
      "a bare basename citation matches by path suffix",
      {
        [LIB]: `${VIA_SHARE}\n${LOAD_ROWS}`,
        "/src/features/x/__tests__/public-share.integration.test.ts": DUMMY,
      },
    ],
  ])("%s", (_case, files) => {
    expect(run(files)).toHaveLength(0);
  });

  test.each<[string, string, string]>([
    ["without a cited test file", `${TAG} by the loader flow`, "cites no test file"],
    [
      "citing a missing test file",
      `${TAG} via src/__tests__/missing.integration.test.ts`,
      'cites "src/__tests__/missing.integration.test.ts"',
    ],
  ])("ignore tag %s is reported", (_case, tag, message) => {
    const messages = run({ [LIB]: `${tag}\n${LOAD_ROWS}` });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(message);
  });

  test.each<[string, string, string]>([
    [
      "citing a missing test",
      `${FILE_TAG} via src/__tests__/missing.integration.test.ts\n${LOAD_ROWS}\n${MAP_ROW}`,
      'cites "src/__tests__/missing.integration.test.ts"',
    ],
    ["without a cited test", `${FILE_TAG} by the loader flow\n${LOAD_ROWS}`, "cites no test file"],
  ])("file-wide pragma %s is one violation on line 1", (_case, source, message) => {
    const violations = sourcesOf({ [LIB]: source });
    expect(violations).toHaveLength(1);
    expect(violations[0]?.line).toBe(1);
    expect(violations[0]?.message).toContain(message);
  });

  test("file-wide pragma after the first statement does not exempt the exports", () => {
    const source = `${LOAD_ROWS}\n${FILE_TAG} via rows.integration.test.ts\n${MAP_ROW}`;
    expect(run({ [LIB]: source, [ROWS_TEST]: DUMMY })).toEqual(NO_TEST);
  });

  test("two citations with one missing file report once", () => {
    const tag = `${TAG} via a.integration.test.ts and b.integration.test.ts`;
    const messages = run({
      [LIB]: `${tag}\n${LOAD_ROWS}`,
      "/src/__tests__/a.integration.test.ts": DUMMY,
    });
    expect(messages).toHaveLength(1);
  });
});

describe("guard-lib-test-coverage — export default function (coverage-gap fix)", () => {
  const source = "export default function addFees(base: number): number { return base * 1.02; }";

  test("export default function is detected as an exported callable", () => {
    expect(run({ [LIB]: source })).toEqual(NO_TEST);
  });

  test("export default function with a linked, referencing test → green", () => {
    const testSource = `import addFees from "../calc";\naddFees(100);`;
    expect(run({ [LIB]: source, [TEST]: testSource })).toHaveLength(0);
  });
});

describe("guard-lib-test-coverage — names with $", () => {
  const format$ = "export function format$(base: number): number { return base; }";

  test("export format$ is covered by a reference to format$", () => {
    expect(run({ [LIB]: format$, [TEST]: uses("format$") })).toHaveLength(0);
  });

  test("a reference to format$ does not cover the format export", () => {
    const lib = `export function format(base: number): number { return base; }\n${format$}`;
    expect(run({ [LIB]: lib, [TEST]: uses("format$") })).toEqual([
      expect.stringContaining("format"),
    ]);
  });
});
