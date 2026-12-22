import { describe, expect, spyOn, test } from "bun:test";
import { Project } from "ts-morph";
import { GUARDS, guardBatches, runGuardsCli } from "../run-guards";

describe("guardBatches", () => {
  test("every registered guard runs exactly once", () => {
    const batched = guardBatches(GUARDS).flat();
    expect(batched).toHaveLength(GUARDS.length);
    expect(new Set(batched)).toEqual(new Set(GUARDS));
  });

  test("a selection without a type checker guard needs one project only", () => {
    const fileSize = GUARDS.filter((guard) => guard.name === "File Size");
    expect(guardBatches(fileSize)).toEqual([fileSize]);
  });
});

test("a run builds one project per batch, so the type checker's memory is not kept", () => {
  const builtFor: string[][] = [];
  const silenced = [spyOn(console, "log"), spyOn(console, "error")].map((spy) =>
    spy.mockImplementation(() => {}),
  );
  try {
    runGuardsCli(["--only=HTML-Escape Guard,File Size"], {
      acquireSlot: () => () => {},
      buildProject: (guards) => {
        builtFor.push(guards.map((guard) => guard.name));
        return new Project({ useInMemoryFileSystem: true });
      },
    });
  } finally {
    for (const spy of silenced) spy.mockRestore();
  }
  expect(builtFor).toEqual([["HTML-Escape Guard"], ["File Size"]]);
});
