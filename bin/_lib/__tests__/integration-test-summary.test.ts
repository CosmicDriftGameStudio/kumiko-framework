import { describe, expect, test } from "bun:test";
import { parseBunTestRunOutput, isIntegrationPerfFile, integrationRunModeFromArgv } from "../integration-test";
import { printIntegrationSummary } from "../../../scripts/run-integration-tests";

describe("parseBunTestRunOutput", () => {
  test.each<[string, string[], ReturnType<typeof parseBunTestRunOutput>]>([
    [
      "parses pass/fail/tests/files from bun footer",
      ["(pass) foo [1ms]", "", " 20 pass", " 5 fail", "Ran 25 tests across 2 files. [804.00ms]"],
      { pass: 20, fail: 5, tests: 25, files: 2 },
    ],
    [
      "uses the last Ran line when output contains noise",
      [
        "Ran 1 tests across 99 files.",
        "(pass) ok",
        " 3 pass",
        " 0 fail",
        "Ran 3 tests across 1 files. [10ms]",
      ],
      { pass: 3, fail: 0, tests: 3, files: 1 },
    ],
    ["returns null when bun summary is missing", ["no tests here"], null],
  ])("%s", (_name, lines, expected) => {
    expect(parseBunTestRunOutput(lines.join("\n"))).toEqual(expected);
  });
});

describe("isIntegrationPerfFile", () => {
  test("matches perf gate filenames", () => {
    const src = "packages/framework/src";
    expect(isIntegrationPerfFile(`${src}/pipeline/__tests__/perf-rebuild.integration.test.ts`)).toBe(true);
    expect(isIntegrationPerfFile(`${src}/event-store/__tests__/get-stream-version-perf.integration.test.ts`)).toBe(
      true,
    );
    expect(isIntegrationPerfFile(`${src}/event-store/__tests__/snapshot.integration.test.ts`)).toBe(false);
  });
});

describe("integrationRunModeFromArgv", () => {
  test("defaults to bulk", () => {
    expect(integrationRunModeFromArgv([])).toBe("bulk");
  });

  test("selects perf from --perf flag", () => {
    expect(integrationRunModeFromArgv(["--perf"])).toBe("perf");
  });
});

describe("printIntegrationSummary", () => {
  const oneFile = ["packages/a/__tests__/one.integration.test.ts"];
  const onePassed = { pass: 1, fail: 0, tests: 1, files: 1 };

  test.each<[string, string[], Parameters<typeof printIntegrationSummary>[1], number, string[]]>([
    [
      "flags a file-count mismatch against the single combined run",
      [...oneFile, "packages/b/__tests__/two.integration.test.ts"],
      { totals: { pass: 1, fail: 2, tests: 3, files: 1 }, exitCode: 1, noMatchingFiles: false },
      1,
      ["Files: 1/2 executed", "MISMATCH", "Tests: 1 pass, 2 fail (3 total)"],
    ],
    [
      "flags a non-zero bun exit even when every test passed",
      oneFile,
      { totals: onePassed, exitCode: 3, noMatchingFiles: false },
      1,
      ["bun test exited 3", "Integration run FAILED."],
    ],
    [
      "fails when bun printed no summary at all, even with exit 0",
      oneFile,
      { totals: null, exitCode: 0, noMatchingFiles: false },
      1,
      ["MISMATCH"],
    ],
    [
      "fails when bun reports no matching test files, even if the counts line up",
      oneFile,
      { totals: onePassed, exitCode: 0, noMatchingFiles: true },
      1,
      ["no matching test files"],
    ],
    [
      "stays green on a clean single-file run",
      oneFile,
      { totals: onePassed, exitCode: 0, noMatchingFiles: false },
      0,
      ["Integration run complete."],
    ],
  ])("%s", (_name, includedFiles, result, expectedExit, expectedLines) => {
    const logs: string[] = [];
    const origLog = console.log;
    const origError = console.error;
    console.log = (...args: unknown[]) => logs.push(args.map(String).join(" "));
    console.error = (...args: unknown[]) => logs.push(args.map(String).join(" "));

    try {
      const { exitCode } = printIntegrationSummary({ includedFiles }, result, "bulk");

      expect(exitCode).toBe(expectedExit);
      for (const expected of expectedLines) expect(logs.join("\n")).toContain(expected);
    } finally {
      console.log = origLog;
      console.error = origError;
    }
  });
});
