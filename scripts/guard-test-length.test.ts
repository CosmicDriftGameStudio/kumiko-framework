import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitEnv } from "@cosmicdrift/kumiko-guards";
import { changedTestFiles, findLongTests, linesOverBudget, TEST_LINE_BUDGETS, TOLERATED_LINES } from "./guard-test-length";

const { setup, perCase } = TEST_LINE_BUDGETS.unit;
const lines = (count: number) => "const line = 1;\n".repeat(count);
const oneCase = (extra = 0) => `${lines(setup + perCase - 1 + extra)}test("a", () => {});\n`;

describe("linesOverBudget", () => {
  test.each([
    ["exactly at the budget", "a.test.ts", oneCase(), 0],
    ["one line above", "a.test.ts", oneCase(1), 1],
    ["imports, comments and blank lines are free", "a.test.ts", `import {\n  a,\n} from "a";\n// why\n\n${oneCase()}`, 0],
    ["the tsx budget is larger", "a.test.tsx", oneCase(1), 0],
    ["the integration budget is larger", "a.integration.test.ts", oneCase(1), 0],
    ["rows of an inline table count as cases", "a.test.ts", `${oneCase(19)}test.each([1, 2])("t", () => {});`, 0],
    ["rows of a named table count as cases", "a.test.ts", `const R = [1, 2] as const;\n${oneCase(18)}test.each(R)("t", () => {});`, 0],
    ["rows passed to a helper of the file count as cases", "a.test.ts", `function all(n: string, rows: number[]) {\ntest.each(rows)("t", () => {});\n}\nall("a", [1, 2]);\nconst R = [3, 4, 5, 6, 7];\nall("b", R);\n${oneCase(64)}`, 0],
    ["a spread table counts its rows", "a.test.ts", `function all(rows: number[]) {\ntest.each([...rows, 9])("t", () => {});\n}\nall([1, 2, 3, 4]);\n${oneCase(46)}`, 0],
    ["the entries of an object count as cases", "a.test.ts", `test.each(Object.entries({ a: 1, b: 2, c: 3, d: 4 }))("%s", () => {});\n${oneCase(40)}`, 1],
    ["tables inside an outer table count together", "a.test.ts", `describe.each(Object.entries({ x: { a: 1, b: 2 }, y: { c: 3, d: 4, e: 5 } }))("%s", (_rule, cases) => {\ntest.each(Object.entries(cases))("%s", () => {});\n});\n${oneCase(48)}`, 1],
    ["an object the guard cannot read counts as three rows", "a.test.ts", `test.each(Object.entries(load()))("%s", () => {});\n${oneCase(30)}`, 1],
    ["a table the guard cannot read counts as three rows", "a.test.ts", `const all = (rows: number[]) => test.each(rows)("t", () => {});\n${oneCase(30)}`, 1],
    ["a conditional case counts once", "a.test.ts", `${oneCase(9)}test.skipIf(true)("t", () => {});`, 0],
    ["describe is not a case", "a.test.ts", `${oneCase()}describe("d", () => {});`, 1],
    ["a file without cases is a helper", "a.test.ts", lines(500), 0],
    ["an opt-out with a reason", "a.test.ts", `// kumiko-lint-ignore-file test-length protocol trace\n${oneCase(50)}`, 0],
    ["an opt-out inside a string does not count", "a.test.ts", `const s = "// kumiko-lint-ignore-file test-length x";\n${oneCase(5)}`, 6],
    ["a renamed import still counts as a case", "a.test.ts", `import { test as t } from "bun:test";\n${oneCase(12).replace("test(", "t(")}`, 12],
    ["an opt-out without a reason does not count", "a.test.ts", `// kumiko-lint-ignore-file test-length\n${oneCase(5)}`, 5],
  ])("%s", (_name, path, text, over) => {
    expect(linesOverBudget(path, text)).toBe(over);
  });
});

test("changedTestFiles keeps added, changed and moved tests and drops the rest", () => {
  const status = ["A", "new.test.ts", "M", "öld.test.tsx", "R090", "a.test.ts", "b.test.ts", "D", "gone.test.ts", "M", "src.ts", ""];
  expect(changedTestFiles(status.join("\0"))).toEqual([
    { path: "new.test.ts" },
    { path: "öld.test.tsx", before: "öld.test.tsx" },
    { path: "b.test.ts", before: "a.test.ts" },
  ]);
});

describe("findLongTests", () => {
  const repo = mkdtempSync(join(tmpdir(), "test-length-"));
  afterAll(() => rmSync(repo, { recursive: true, force: true }));
  const run = (...args: string[]) => {
    const result = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd: repo, env: gitEnv() });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  };
  const commit = async (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) await Bun.write(join(repo, path), text);
    run("add", "-A");
    run("commit", "-qm", "c");
  };

  test("reports new long files and grown ones, not tolerated, frozen, shrunk or moved ones", async () => {
    const long = TOLERATED_LINES + 9;
    run("init", "-q", "-b", "main");
    await commit({ "same.test.ts": oneCase(long), "grown.test.ts": oneCase(long), "bit.test.ts": oneCase(long), "shrunk.test.ts": oneCase(long), "moved.test.ts": `${oneCase(long)}// m\n` });
    run("checkout", "-qb", "pr");
    run("mv", "moved.test.ts", "target.test.ts");
    await commit({
      "same.test.ts": oneCase(long).replace("= 1", "= 2"),
      "grown.test.ts": oneCase(long + TOLERATED_LINES + 1),
      "bit.test.ts": oneCase(long + TOLERATED_LINES),
      "shrunk.test.ts": oneCase(long - 1),
      "new.test.ts": oneCase(TOLERATED_LINES + 1),
      "fine.test.ts": oneCase(TOLERATED_LINES),
    });
    await Bun.write(join(repo, "fine.test.ts"), oneCase(500));
    expect(findLongTests(repo, "main")).toEqual([
      "grown.test.ts: 30 lines over the budget (was 19)",
      "new.test.ts: 11 lines over the budget",
    ]);
  });
});
