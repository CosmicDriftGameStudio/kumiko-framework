import { describe, expect, test } from "bun:test";
import {
  GUARD_SUITES_STEP_NAME,
  parseCheckPhases,
  parseStaticGroups,
  selectStaticSteps,
} from "../check-phases";

describe("parseCheckPhases", () => {
  test("without --phase every phase runs, so a plain `kumiko check` is unchanged", () => {
    expect([...parseCheckPhases([])].sort()).toEqual(["static", "tests"]);
    expect([...parseCheckPhases(["--verbose"])].sort()).toEqual(["static", "tests"]);
  });

  test("selects a single phase", () => {
    expect([...parseCheckPhases(["--phase=static"])]).toEqual(["static"]);
    expect([...parseCheckPhases(["--phase=tests"])]).toEqual(["tests"]);
  });

  test("a repeated flag selects the union", () => {
    expect([...parseCheckPhases(["--phase=static", "--phase=tests"])].sort()).toEqual([
      "static",
      "tests",
    ]);
  });

  test("an unknown phase fails instead of silently running nothing", () => {
    expect(() => parseCheckPhases(["--phase=unit"])).toThrow(/Unknown check phase\(s\): unit/);
    expect(() => parseCheckPhases(["--phase="])).toThrow(/Unknown check phase/);
  });
});

describe("static step groups", () => {
  const steps = [
    { name: GUARD_SUITES_STEP_NAME },
    { name: "Biome (framework)" },
    { name: "License Check" },
  ];
  const namesFor = (args: readonly string[]) =>
    selectStaticSteps(steps, parseStaticGroups(args)).map((step) => step.name);

  test("without --static-group every step runs", () => {
    expect(namesFor(["--phase=static"])).toEqual(steps.map((step) => step.name));
  });

  test("the two groups split the steps without overlap or loss", () => {
    const guardSuites = namesFor(["--static-group=guard-suites"]);
    const other = namesFor(["--static-group=other"]);
    expect(guardSuites).toEqual([GUARD_SUITES_STEP_NAME]);
    expect([...guardSuites, ...other]).toEqual(steps.map((step) => step.name));
  });

  test("an unknown group is rejected instead of running nothing", () => {
    expect(() => parseStaticGroups(["--static-group=guards"])).toThrow(
      /Unknown static group\(s\): guards/,
    );
  });
});
