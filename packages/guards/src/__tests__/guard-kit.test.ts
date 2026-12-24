import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { baselineRatchet } from "../_lib/baseline-ratchet";
import { compareToBaseline } from "../_lib/guard-kit";
import { useTempDirs } from "./source-fixtures";

type Counts = Record<string, number>;

describe("compareToBaseline", () => {
  test.each<[string, Counts, Counts, [string, number, number][], number]>([
    ["passes at the baseline", { "a.ts": 2 }, { "a.ts": 2 }, [], 0],
    ["flags a file that gained a hotspot", { "a.ts": 3 }, { "a.ts": 2 }, [["a.ts", 2, 3]], 0],
    ["flags a file missing from the baseline", { "new.ts": 1 }, {}, [["new.ts", 0, 1]], 0],
    ["counts reductions instead of failing", { "a.ts": 1 }, { "a.ts": 4 }, [], 3],
    ["a file dropped from the scan is fully reduced", {}, { "gone.ts": 2 }, [], 2],
    [
      "does not let a reduction elsewhere mask a regression",
      { "a.ts": 5, "b.ts": 0 },
      { "a.ts": 3, "b.ts": 2 },
      [["a.ts", 3, 5]],
      2,
    ],
  ])("%s", (_name, hits, baselineCounts, regressed, reduced) => {
    const regressions = regressed.map(([file, baseline, current]) => ({ file, baseline, current }));
    expect(compareToBaseline(hits, baselineCounts)).toMatchObject({ regressions, reduced });
  });
});

describe("baselineRatchet", () => {
  const tempDir = useTempDirs();
  let file = "";
  let logSpy: Mock<typeof console.log>;
  beforeEach(() => {
    file = join(tempDir("guard-kit-baseline-"), "baseline.json");
    logSpy = spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => logSpy.mockRestore());

  function ratchetWith(frozen?: Counts) {
    const ratchet = baselineRatchet({ file, formatVersion: 1, unit: "hit(s)" });
    if (frozen !== undefined) ratchet.write(frozen);
    return ratchet;
  }

  function ratchetOnDisk(content: object) {
    file = join(
      tempDir("guard-kit-", { "baseline.json": JSON.stringify(content) }),
      "baseline.json",
    );
    return ratchetWith();
  }

  test.each<Counts>([{}, { "a.ts": 0 }])("no baseline file and %j passes silently", (counts) => {
    expect(ratchetWith().check(counts, "fix it")).toEqual([]);
    expect(logSpy).not.toHaveBeenCalled();
  });

  test("no baseline file fails every unfrozen entry", () => {
    const violations = ratchetWith().check({ "a.ts": 5, "b.ts": 0 }, "fix it");
    const message = expect.stringMatching(/without a baseline file[\s\S]*--write-baseline/);
    expect(violations).toEqual([{ file: "a.ts", line: 1, message, kind: "regression" }]);
  });

  test("no baseline file resolves the line of a finding", () => {
    const violations = ratchetWith().check({ "a.ts": 2 }, "fix it", { resolveLine: () => 7 });
    expect(violations.map((violation) => violation.line)).toEqual([7]);
  });

  test("the frozen counts pass", () => {
    expect(ratchetWith({ "a.ts": 2 }).check({ "a.ts": 2 }, "fix it")).toEqual([]);
  });

  test("an old baseline carrying generated and total is still read", () => {
    const old = { format: 1, generated: "2020-01-01", total: 2, perFile: { "a.ts": 2 } };
    expect(ratchetOnDisk(old).check({ "a.ts": 2 }, "fix it")).toEqual([]);
  });

  test("a regression carries its resolved line, 1 without a resolver", () => {
    const ratchet = ratchetWith({ "a.ts": 1 });
    const resolveLine = (path: string) => (path === "a.ts" ? 42 : 1);
    const message = "hit(s) over baseline: baseline=1 current=3 (+2). fix it";
    const regression = { file: "a.ts", message, kind: "regression" as const };
    expect(ratchet.check({ "a.ts": 3 }, "fix it", { resolveLine })).toEqual([
      { ...regression, line: 42 },
    ]);
    expect(ratchet.check({ "a.ts": 3 }, "fix it")).toEqual([{ ...regression, line: 1 }]);
  });

  test("a smaller count is reported as a stale baseline", () => {
    const ratchet = ratchetWith({ "a.ts": 3 });
    const violations = ratchet.check({ "a.ts": 1 }, "fix it", { resolveLine: () => 8 });
    const message = expect.stringMatching(
      /under baseline: baseline=3 current=1[\s\S]*--write-baseline/,
    );
    expect(violations).toEqual([{ file: "a.ts", line: 8, message, kind: "headroom" }]);
  });

  test("a regression and a stale entry are reported in the same run", () => {
    const violations = ratchetWith({ "a.ts": 1, "b.ts": 3 }).check({ "a.ts": 2, "b.ts": 1 }, "fix");
    const messages = violations.map(({ file: path, message }) => `${path}: ${message}`).sort();
    expect(messages).toEqual([
      expect.stringMatching(/^a\.ts: .*over baseline/),
      expect.stringMatching(/^b\.ts: .*under baseline/),
    ]);
  });

  test("write() stores only format and perFile", () => {
    ratchetWith({ "a.ts": 2 });
    const written: unknown = JSON.parse(readFileSync(file, "utf-8"));
    expect(written).toEqual({ format: 1, perFile: { "a.ts": 2 } });
  });

  test("format drift names formatDriftRemediation, else the regression remediation", () => {
    const ratchet = ratchetOnDisk({ format: 0, generated: "2020-01-01", total: 0, perFile: {} });
    const formatDriftRemediation = "regenerate the baseline";
    const drift = ratchet.check({ "a.ts": 1 }, "split the function", { formatDriftRemediation });
    expect(drift).toHaveLength(1);
    expect(drift[0]?.message).toContain("regenerate the baseline");
    expect(drift[0]?.message).not.toContain("split the function");
    const fallback = ratchet.check({ "a.ts": 1 }, "split the function");
    expect(fallback[0]?.message).toContain("split the function");
  });

  test.each([
    [["--write-baseline"], true, []],
    [[], false, ["a.ts"]],
  ])("handleCli() with argv %j returns %p", (flags, handled, stillReported) => {
    const ratchet = ratchetWith();
    const originalArgv = process.argv;
    process.argv = [...originalArgv.slice(0, 2), ...flags];
    try {
      expect(ratchet.handleCli({ "a.ts": 2 })).toBe(handled);
    } finally {
      process.argv = originalArgv;
    }
    const reported = ratchet.check({ "a.ts": 2 }, "fix it").map((violation) => violation.file);
    expect(reported).toEqual(stillReported);
  });
});
