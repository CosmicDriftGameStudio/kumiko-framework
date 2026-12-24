import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Project } from "ts-morph";
import { type AstGuard, selectOnlyByName } from "../_lib/guard-kit";
import { GUARDS, guardBatches, runGuardsCli } from "../run-guards";
import { REPO_CHECKS, runRepoChecksCli } from "../run-repo-checks";
import { rootOf } from "./_rule-stage";
import { useTempDirs } from "./source-fixtures";

const tempDir = useTempDirs();
const emptyProject = () => new Project({ useInMemoryFileSystem: true });
const namesOf = (entries: readonly { name: string }[]) => entries.map((entry) => entry.name);

let logSpy: Mock<typeof console.log>;
let errorSpy: Mock<typeof console.error>;
const printedBy = (spy: Mock<typeof console.log>) =>
  spy.mock.calls.map((args) => args.join(" ")).join("\n");

beforeEach(() => {
  logSpy = spyOn(console, "log").mockImplementation(() => {});
  errorSpy = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  logSpy.mockRestore();
  errorSpy.mockRestore();
});

function countingSlot() {
  const count = { acquired: 0, released: 0 };
  const acquireSlot = () => {
    count.acquired++;
    return () => {
      count.released++;
    };
  };
  return { count, acquireSlot };
}

type RatchetGuard = AstGuard & { writeBaseline: NonNullable<AstGuard["writeBaseline"]> };
const isRatchetGuard = (guard: AstGuard): guard is RatchetGuard =>
  guard.writeBaseline !== undefined;

function spyOnBaselineWriters() {
  const writers = GUARDS.filter(isRatchetGuard).map((guard) => ({
    name: guard.name,
    spy: spyOn(guard, "writeBaseline").mockImplementation(() => {}),
  }));
  return {
    /** One entry per write: which guard, and the files it was handed. */
    writes: () =>
      writers.flatMap(({ name, spy }) =>
        spy.mock.calls.map(([files]) => ({
          name,
          files: files.map((file): string => file.getFilePath()),
        })),
      ),
    restore: () => {
      for (const { spy } of writers) spy.mockRestore();
    },
  };
}

const GUARD = GUARDS[0]?.name ?? "";
const CHECK = REPO_CHECKS[0]?.name ?? "";
const GUARD_NEEDS_WRITE = "--guard=<name> is only valid with --write-baseline";

describe("rejected flags exit 1 and say why", () => {
  test.each<[string[], string[]]>([
    [["--only=nope"], ['"nope"', ...namesOf(GUARDS)]],
    [["--only="], []],
    [[`--only=${GUARD}`, "--write-baseline"], ["cannot be combined"]],
    [["--write-baseline"], ["--guard=<name>"]],
    [["--guard=test-timeouts"], [GUARD_NEEDS_WRITE]],
    [["--write-baseline", "--guard=does-not-exist"], ['Unknown guard "does-not-exist"']],
    [["--write-baseline", "--guard=Complexity Check", "--bogus-flag"], ["--bogus-flag"]],
  ])("guards %j", (argv, reasons) => {
    const writers = spyOnBaselineWriters();
    try {
      expect(runGuardsCli(argv)).toBe(1);
      expect(reasons.filter((reason) => !printedBy(errorSpy).includes(reason))).toEqual([]);
      expect(writers.writes()).toEqual([]);
    } finally {
      writers.restore();
    }
  });

  test.each<[string[], string[]]>([
    [["--only=nope"], ['"nope"', ...namesOf(REPO_CHECKS)]],
    [["--only="], []],
    [[`--only=${CHECK}`, "--write-baseline"], ["cannot be combined"]],
    [[`--only=${CHECK}`, `--guard=${CHECK}`], ["only valid with --write-baseline"]],
    [["--guard=guard-raw-sql"], ["only valid with --write-baseline"]],
    [["--write-baseline"], ["--write-baseline needs --guard=<name>"]],
    [["--write-baseline", "--guard=nope"], ["guard-raw-sql"]],
    [["--write-baseline", "--guard=Test-Stack-Drift Guard"], ["no ratchet baseline"]],
  ])("checks %j", async (argv, reasons) => {
    expect(await runRepoChecksCli(argv)).toBe(1);
    expect(reasons.filter((reason) => !printedBy(errorSpy).includes(reason))).toEqual([]);
  });
});

describe("--only", () => {
  test("guards --explain lists only the selected guards", () => {
    const [first, second] = namesOf(GUARDS);
    expect(runGuardsCli([`--only=${first}`, "--explain"], { buildProject: emptyProject })).toBe(0);
    expect(printedBy(logSpy)).toContain(String(first));
    expect(printedBy(logSpy)).not.toContain(String(second));
  });

  test("keeps the registry order, whatever order the names are given in", () => {
    const [first, second] = namesOf(REPO_CHECKS);
    const selected = selectOnlyByName(`--only=${second}, ${first}`, REPO_CHECKS, "check");
    expect(selected).toEqual(REPO_CHECKS.slice(0, 2));
  });
});

describe("guard run slot", () => {
  test("is released when building the project throws", () => {
    const { count, acquireSlot } = countingSlot();
    const buildProject = () => {
      throw new Error("boom");
    };
    expect(() => runGuardsCli([], { acquireSlot, buildProject })).toThrow("boom");
    expect(count).toEqual({ acquired: 1, released: 1 });
  });

  test.each([
    ["--bogus-flag", 1],
    ["--guard=x", 1],
    ["--explain", 0],
  ])("%s takes no slot and exits %i", (flag, exitCode) => {
    const { count, acquireSlot } = countingSlot();
    expect(runGuardsCli([flag], { acquireSlot, buildProject: emptyProject })).toBe(exitCode);
    expect(count.acquired).toBe(0);
  });
});

describe("--write-baseline --guard=<name>", () => {
  test("guards: only the named guard writes, from the files of the given roots", () => {
    // A tiny fixture repo: scanning the real checkout blew the 5s test budget under CI load.
    const dir = tempDir("write-baseline-", { "packages/pkg/src/index.ts": "export {};\n" });
    const writers = spyOnBaselineWriters();
    try {
      const deps = { writeBaselineRoots: [rootOf("library", dir)] };
      expect(runGuardsCli(["--write-baseline", "--guard=Complexity Check"], deps)).toBe(0);
      const file = join(dir, "packages/pkg/src/index.ts");
      expect(writers.writes()).toEqual([{ name: "Complexity Check", files: [file] }]);
    } finally {
      writers.restore();
    }
  });

  test("checks: guard-raw-sql writes its baseline file", async () => {
    const dir = tempDir("raw-sql-cli-", {
      "src/x.ts": '// kumiko-lint-ignore raw-sql reason here\nawait client.unsafe("SELECT 1");\n',
    });
    const argv = ["--write-baseline", "--guard=guard-raw-sql"];
    expect(await runRepoChecksCli(argv, [rootOf("app", dir)])).toBe(0);
    expect(existsSync(join(dir, ".kumiko-raw-sql-baseline.json"))).toBe(true);
  });
});

describe("guardBatches", () => {
  test("every registered guard runs exactly once", () => {
    const batched = guardBatches(GUARDS).flat();
    expect(batched).toHaveLength(GUARDS.length);
    expect(new Set(batched)).toEqual(new Set(GUARDS));
  });

  test("a selection without a type checker guard needs one project only", () => {
    const fileSize = GUARDS.filter((guard) => guard.name === "File Size");
    expect(fileSize).toHaveLength(1);
    expect(guardBatches(fileSize)).toEqual([fileSize]);
  });

  test("a run builds one project per batch, so the type checker's memory is not kept", () => {
    const builtFor: string[][] = [];
    runGuardsCli(["--only=HTML-Escape Guard,File Size"], {
      acquireSlot: () => () => {},
      buildProject: (guards) => {
        builtFor.push(namesOf(guards));
        return emptyProject();
      },
    });
    expect(builtFor).toEqual([["HTML-Escape Guard"], ["File Size"]]);
  });
});
