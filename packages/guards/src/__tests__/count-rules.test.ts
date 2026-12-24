import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SourceFile } from "ts-morph";
import {
  findIssueRefOnlyComments,
  isIssueRefOnlyComment,
  issueRefOnlyCounts,
} from "../guard-comment-issue-ref-only";
import { dataTestidCounts } from "../guard-data-testid";
import { MAX_FILE_LINES, MAX_TEST_FILE_LINES, oversizedFileLines } from "../guard-file-size";
import { findWeakIgnoreReasons, weakIgnoreReasonCounts } from "../guard-ignore-tag-reason";
import {
  countMockCalls,
  check as integrationMocks,
  MOCK_EXEMPTION_REASONS,
  toPosixPath,
} from "../guard-integration-mocks";
import { testEnvWriteCounts } from "../guard-test-env-writes";
import { weakAssertionTestCounts } from "../guard-weak-assertions";
import { rootOf } from "./_rule-stage";
import { memoryProject, useTempDirs, writeFiles } from "./source-fixtures";

const tempDir = useTempDirs();
const TEST_FILE = "packages/a/src/__tests__/x.test.ts";

/** Runs a counting rule over in-memory files whose paths are relative to the repo. */
function countsIn<Counts>(
  count: (files: SourceFile[], roots: { absPath: string }[]) => Counts,
  files: Record<string, string>,
): Counts {
  const absolute = Object.entries(files).map(([file, source]) => [`/repo/${file}`, source]);
  return count(memoryProject(Object.fromEntries(absolute)).getSourceFiles(), [
    { absPath: "/repo" },
  ]);
}

describe("ignore-tag-reason guard", () => {
  const weakLines = (source: string) =>
    findWeakIgnoreReasons(source).map((site) => Number(site.line));

  test.each([
    "// kumiko-lint-ignore raw-sql",
    "// kumiko-lint-ignore raw-sql legacy",
    "// kumiko-lint-ignore-file lib-test-coverage ok",
    "// kumiko-lint-ignore raw-sql todo: later",
    "// kumiko-lint-ignore cross-feature-import invite-flow",
    "// kumiko-lint-ignore cross-feature-import two words",
    "/* kumiko-lint-ignore raw-sql short */",
    "const a = 1; // kumiko-lint-ignore raw-sql,comment-lang tmp",
    "// biome-ignore lint/plugin: legacy",
    "// biome-ignore lint/plugin: todo later",
    "// biome-ignore lint/plugin: demo",
    "// biome-ignore lint/plugin:",
    "// biome-ignore-all lint/style/noProcessEnv: tmp",
    "/* biome-ignore-start lint/plugin: later */",
    "// note: kumiko-lint-ignore test-title",
    "// biome-ignore lint/style/noNonNullAssertion: legacy; kumiko-lint-ignore cross-feature-import x",
  ])("flags a missing, generic or too short reason: %s", (comment) => {
    expect(weakLines(`${comment}\nexport const value = 1;\n`)).toEqual([1]);
  });

  test.each([
    "// kumiko-lint-ignore raw-sql migration reads the catalog table directly",
    "/* kumiko-lint-ignore raw-sql the catalog has no entity */",
    "// kumiko-lint-ignore-file lib-test-coverage integration-covered via packages/x/y.test.ts",
    "const a = 1; // kumiko-lint-ignore raw-sql,comment-lang fixture text for the parser",
    "// kumiko-lint-ignore comment-issue-ref-only <reason>",
    "// Opt-out: add kumiko-lint-ignore anywhere in the sentence",
    "// kumiko-lint-ignore",
    "// biome-ignore lint/plugin: the demo app serves its fonts from its own public folder",
    "// biome-ignore-all lint/style/noProcessEnv: wiring is read before the env contract is parsed",
    "// biome-ignore lint/plugin: <reason>",
    "// biome-ignore format: generated table keeps its column layout for review",
  ])("leaves a real reason, a documentation placeholder and prose alone: %s", (comment) => {
    expect(weakLines(`${comment}\nexport const value = 1;\n`)).toEqual([]);
  });

  test("ignores tags in strings and reports the right line in block comments and long files", () => {
    const filler = "export const v = 1;\n".repeat(50);
    expect(
      weakLines(`const doc = "// kumiko-lint-ignore raw-sql legacy";
/**
 * Escape hatch below.
 * kumiko-lint-ignore raw-sql todo
 */`),
    ).toEqual([4]);
    expect(
      weakLines(
        `${filler}// kumiko-lint-ignore raw-sql legacy\n${filler}/* a\n   kumiko-lint-ignore raw-sql todo */`,
      ),
    ).toEqual([51, 103]);
  });

  test("counts hits per file relative to the repo root and skips declaration files", () => {
    const counted = countsIn(weakIgnoreReasonCounts, {
      "packages/a/src/one.ts":
        "// kumiko-lint-ignore raw-sql legacy\nconst a = 1; // kumiko-lint-ignore raw-sql tmp\n",
      "packages/a/src/clean.ts": "// kumiko-lint-ignore raw-sql explains the exception in full\n",
      "packages/a/src/types.d.ts": "// kumiko-lint-ignore raw-sql x\n",
    });
    expect(counted).toEqual({
      counts: { "packages/a/src/one.ts": 2 },
      firstLine: { "packages/a/src/one.ts": 1 },
    });
  });
});

describe("comment-issue-ref-only guard", () => {
  test.each([
    "// #1234",
    "// See fw#3646.",
    "// Fix for ent#12",
    "// Phase 3",
    "// round5",
    "// Phase 3.",
    "/** S2.H1 */",
    "// Follow-up: kumiko-framework#88, Wave 4",
  ])("flags a comment that only references a tracker or plan: %s", (comment) => {
    expect(isIssueRefOnlyComment(comment)).toBe(true);
  });

  test.each([
    "// Retry once because the upstream socket closes early (fw#12).",
    "// oven-sh/bun#5 crashes on empty request bodies",
    "// Phase 2 rows still lack the tenant column, so fall back to the default.",
    "// Pinned to v1.2.3 until the parser handles BOM input",
    "// See https://github.com/oven-sh/bun/issues/5",
    "// &#39; is the escaped apostrophe",
    "// A plain comment without any reference",
    "// see extractors/round2.ts",
    "// see round2.ts",
    "// load phase1.sql",
    "// see dir/S2.H1",
    "// kumiko-lint-ignore test-timeouts #3118 paces repeated dispatch attempts, nothing to poll for",
    "// #12 kumiko-lint-ignore comment-issue-ref-only upstream mirror",
  ])("leaves a comment with an explanation, an ignore tag or no reference alone: %s", (comment) => {
    expect(isIssueRefOnlyComment(comment)).toBe(false);
  });

  test("reads consecutive own-line comments as one paragraph, ignores strings and regexes", () => {
    const hitLines = (source: string) =>
      findIssueRefOnlyComments(source).map((site) => Number(site.line));
    expect(
      hitLines(`// Keeps the order stable for event replays.
// See #12.
const a = 1;

// See #13.

// Phase 4
const b = 2; // #14`),
    ).toEqual([5, 7, 8]);
    expect(hitLines("/**\n * Part of Phase 2.\n */\nexport const value = 1;")).toEqual([1]);
    expect(
      hitLines(`const label = "// #12";
const text = \`/* fw#3 */ \${label}\`;
const pattern = /\\/\\/ #4/;`),
    ).toEqual([]);
  });

  test("counts hits per file relative to the repo root and skips declaration files", () => {
    const counted = countsIn(issueRefOnlyCounts, {
      "packages/a/src/one.ts": "// #1\nconst a = 1; // #2\n",
      "packages/a/src/clean.ts": "// Explains why.\n",
      "packages/a/src/types.d.ts": "// #3\n",
    });
    expect(counted).toEqual({
      counts: { "packages/a/src/one.ts": 2 },
      firstLine: { "packages/a/src/one.ts": 1 },
    });
  });
});

describe("weak-assertions guard", () => {
  test("counts tests whose only matchers are toBeDefined or toBeTruthy", () => {
    const source = `
test("a", () => { expect(load()).toBeDefined(); });
test("b", () => { expect(load()).toBeTruthy(); expect(other()).toBeDefined(); });
it("c", async () => { const value = await load(); expect(value).toBeTruthy(); });`;
    expect(countsIn(weakAssertionTestCounts, { [TEST_FILE]: source })).toEqual({ [TEST_FILE]: 3 });
  });

  test.each(
    Object.entries({
      "another matcher or a modifier": `
test("a", () => { expect(load()).toBeDefined(); expect(load().id).toBe("x"); });
test("b", () => { expect(load()).not.toBeTruthy(); });
test("c", async () => { await expect(load()).resolves.toBeDefined(); });`,
      "another assertion in the body": `
test("a", async () => { await stack.http.writeOk("x", {}); expect(load()).toBeDefined(); });
test("b", () => { screen.getByText("Saved"); expect(load()).toBeTruthy(); });
function assertSaved() { expect(load()).toEqual({ id: "x" }); }
test("c", () => { assertSaved(); expect(load()).toBeDefined(); });`,
      "no expect, or only a describe block": `
test("a", () => { doSomething(); });
describe("group", () => { expect(load()).toBeDefined(); });`,
    }),
  )("does not count tests with %s", (_name, source) => {
    expect(countsIn(weakAssertionTestCounts, { [TEST_FILE]: source })).toEqual({});
  });
});

describe("Data-Testid guard", () => {
  test("counts JSX attributes and spread keys, ignores test files and other attributes", () => {
    const marked = 'export const V = () => <div data-testid="a" />;';
    const counts = countsIn(dataTestidCounts, {
      "packages/a/src/view.tsx":
        'export const V = () => <div data-testid="a"><span data-test="b" /></div>;',
      "packages/a/src/rail.tsx":
        'export const props = (id?: string) => ({ ...(id !== undefined && { "data-testid": id }) });',
      "packages/a/src/__tests__/view.tsx": marked,
      "packages/a/src/view.test.tsx": marked,
      "packages/a/src/clean.tsx":
        'export const V = () => <div aria-label="x" data-state="open" />;',
    });
    expect(counts).toEqual({ "packages/a/src/view.tsx": 2, "packages/a/src/rail.tsx": 1 });
  });
});

describe("File Size guard", () => {
  test("counts files above their limit, never declaration, generated or locale files", () => {
    const big = MAX_TEST_FILE_LINES + 1;
    const lines = {
      "packages/a/src/over.ts": MAX_FILE_LINES + 1,
      "packages/a/src/at.ts": MAX_FILE_LINES,
      "packages/a/src/__tests__/over.ts": big,
      "packages/a/src/at.test.ts": MAX_TEST_FILE_LINES,
      "packages/a/src/mid.integration.ts": MAX_FILE_LINES + 1,
      "e2e/flow.spec.ts": big,
      "packages/a/src/big.d.ts": big,
      "packages/a/src/big.generated.ts": big,
      "packages/a/src/generated/x.ts": big,
      "packages/locale-de/src/strings.ts": big,
    };
    const files = Object.entries(lines).map(([file, count]) => [
      file,
      "export const line = 1;\n".repeat(count),
    ]);
    expect(countsIn(oversizedFileLines, Object.fromEntries(files))).toEqual({
      "packages/a/src/over.ts": MAX_FILE_LINES + 1,
      "packages/a/src/__tests__/over.ts": big,
      "e2e/flow.spec.ts": big,
    });
  });
});

describe("test-env-writes guard", () => {
  test("counts assignments, delete and Object.assign on process.env / Bun.env", () => {
    const writes = `
process.env.A = "1";
process.env["B"] ??= "x";
delete process.env.C;
Bun.env.D = "1";
Object.assign(process.env, { E: "1" });`;
    expect(countsIn(testEnvWriteCounts, { [TEST_FILE]: writes })).toEqual({ [TEST_FILE]: 5 });
  });

  test("does not count reads or withEnv", () => {
    const reads = `
declare function withEnv(o: object, f: () => void): Promise<void>;
const v = process.env.A;
if (process.env.B === "x") {}
await withEnv({ A: "1" }, () => {});`;
    expect(countsIn(testEnvWriteCounts, { [TEST_FILE]: reads })).toEqual({});
  });
});

describe("integration-mocks guard", () => {
  test.each([
    "const fn = mock(async () => ({}));",
    'const s = spyOn(obj, "method");',
    'mock.module("./x", () => ({}));',
    "const fn = jest.fn();",
    'jest.mock("./x");',
    'const s = jest.spyOn(obj, "m");',
    'vi.mock("./x");',
    "const fn = vi.fn();",
    'const s = vi.spyOn(obj, "m");',
  ])("counts %s", (source) => {
    expect(countMockCalls(source)).toBeGreaterThan(0);
  });

  test.each([
    "await ctx.mock(payload);",
    "foo.spyOn(arg);",
    "const u = mockUser();",
    "await spyOnce.run();",
    'const label = "mocked";',
    'await stack.http.writeOk("a:b:c", {}, user);',
  ])("does not count %s", (source) => {
    expect(countMockCalls(source)).toBe(0);
  });

  test("counts every call and normalises backslash separators", () => {
    expect(countMockCalls('spyOn(a, "x");\nspyOn(b, "y");')).toBe(2);
    expect(toPosixPath("samples\\foo\\a.integration.test.ts", "\\")).toBe(
      "samples/foo/a.integration.test.ts",
    );
  });

  test("every file frozen in this repo's baseline carries a written reason", () => {
    const file = join(import.meta.dir, "../../../../.kumiko-integration-mocks-baseline.json");
    const { perFile } = JSON.parse(readFileSync(file, "utf-8"));
    expect(Object.keys(perFile).sort()).toEqual(Object.keys(MOCK_EXEMPTION_REASONS).sort());
  });

  test("freezes integration-test mocks per file and never counts unit tests", async () => {
    const dir = tempDir("integration-mocks-", {
      "src/a.integration.test.ts": 'spyOn(console, "warn");\n',
      "src/b.test.ts": 'spyOn(console, "warn");\n',
    });
    const violation = (message: unknown) => [
      expect.objectContaining({ file: "src/a.integration.test.ts", message }),
    ];
    const withoutBaseline = await integrationMocks.run([rootOf("app", dir)]);
    expect(withoutBaseline.violations).toEqual(
      violation(expect.stringContaining("without a baseline file")),
    );
    expect(withoutBaseline.matchedFiles).toBe(1);

    await integrationMocks.writeBaseline?.([rootOf("app", dir)]);
    writeFiles(dir, {
      "src/a.integration.test.ts": 'spyOn(console, "warn");\nspyOn(console, "log");\n',
      "src/b.test.ts": 'spyOn(a, "x");\nspyOn(b, "y");\nspyOn(c, "z");\n',
    });
    const grown = await integrationMocks.run([rootOf("app", dir)]);
    expect(grown.violations).toEqual(
      violation(expect.stringMatching(/integration-test mock call\(s\)/)),
    );
  });
});
