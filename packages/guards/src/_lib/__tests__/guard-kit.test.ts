import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import type { Project } from "ts-morph";
import { memoryProject, useTempDirs } from "../../__tests__/source-fixtures";
import type { RepoKind } from "../../repo-manifest/index.ts";
import {
  type AstGuard,
  buildGuardKitInventory,
  checkRootFloor,
  explainGuards,
  guardKitPreflightError,
  printGuardKitBanner,
  reportResults,
  runGuards,
} from "../guard-kit";
import type { RepoRoot } from "../roots";
import type { RootScan, ScanSpec } from "../scan-scope";
import type { SecurityBaselineLoad } from "../security-baseline";

// In-memory project keeps the test hermetic: buildSharedProject() would need the
// framework tsconfig, absent in a standalone repo checkout.
const emptyProject = () => memoryProject({});

const SOURCE_SPEC: ScanSpec = { scope: "source", extensions: ["ts"] };
const ONE_FILE = "export const a = 1;";

function repoRoot(name: string, absPath: string, kind: RepoKind = "app"): RepoRoot {
  return {
    name,
    absPath,
    kind,
    manifest: { kind, sourceRoots: ["src"], testGlobs: ["src/**/*.test.ts"] },
    manifestSource: "derived",
  };
}

function rootScan(root: RepoRoot, files: readonly string[], sourceSurface: number): RootScan {
  return { root, files, sourceSurface };
}

const tempDir = useTempDirs();

/** A real directory with a real .ts file — locateFinding() (security baseline) needs existsSync to succeed. */
function rootWithSourceFile(name: string): RepoRoot {
  const absPath = tempDir("guard-kit-root-", { "src/present.ts": "export const x = 1;\n" });
  return repoRoot(name, absPath);
}

/** Injects a fixed answer for `deps.scan`/`deps.resolution.scan`, independent of which roots are passed in. */
function fixedScan(
  scans: readonly RootScan[],
): (guard: AstGuard, roots: readonly RepoRoot[]) => readonly RootScan[] {
  return () => scans;
}

const guardNamed = (name: string, run: AstGuard["run"] = () => ({ violations: [] })) => ({
  name,
  scan: SOURCE_SPEC,
  run,
});

// One guard run over one injected scan of an otherwise empty checkout.
function runOne(
  guard: AstGuard,
  roots: RepoRoot[] = [],
  scans: RootScan[] = [],
  project: Project = emptyProject(),
) {
  const [result] = runGuards([guard], project, { roots, scan: fixedScan(scans) });
  return result;
}

const okGuard: AstGuard = guardNamed("ok-guard");

const throwingGuard: AstGuard = guardNamed("throwing-guard", () => {
  throw new Error("boom");
});

function captureConsole(fn: () => void): string {
  const lines: string[] = [];
  const { log, error } = console;
  const collect = (...parts: unknown[]) => {
    lines.push(parts.map(String).join(" "));
  };
  console.log = collect;
  console.error = collect;
  try {
    fn();
  } finally {
    console.log = log;
    console.error = error;
  }
  return lines.join("\n");
}

describe("runGuards — a throwing guard fails closed instead of crashing the run", () => {
  test("the throw is captured as ok:false with the error; sibling guards still run", () => {
    const results = runGuards([throwingGuard, okGuard], emptyProject(), {
      roots: [],
      scan: fixedScan([]),
    });
    const thrown = results.find((r) => r.name === "throwing-guard");
    const ok = results.find((r) => r.name === "ok-guard");
    expect(thrown?.ok).toBe(false);
    expect(thrown?.error).toContain("boom");
    // the in-process model means one guard's throw must not take the others down.
    expect(ok?.error).toBeUndefined();
    expect(ok?.outcome).toBeDefined();
  });
});

// The three verdicts decide whether a guard reporting "no violations" is
// believed. `deps.scan` is injected so each verdict is reproducible without a real checkout.
describe("runGuards — vacuity verdicts", () => {
  test("no roots scanned → notApplicable, and the guard still passes", () => {
    const result = runOne(okGuard);
    expect(result?.notApplicable).toBe(true);
    expect(result?.ok).toBe(true);
    expect(result?.matchedFiles).toBe(0);
  });

  test("a root narrowed to 0 files with real source surface → legitimate emptiness, passes", () => {
    const root = repoRoot("solon", "/repo/solon");
    const result = runOne(okGuard, [root], [rootScan(root, [], 3)]);
    expect(result?.notApplicable).toBe(false);
    expect(result?.violatingRoots).toBeUndefined();
    expect(result?.ok).toBe(true);
    expect(result?.matchedFiles).toBe(0);
  });

  test("a scan matched files → normal run, guard passes and reports the count", () => {
    const files = ["/repo/src/a.ts", "/repo/src/b.ts"];
    const project = memoryProject({
      "/repo/src/a.ts": ONE_FILE,
      "/repo/src/b.ts": "export const b = 2;",
    });
    const root = repoRoot("solon", "/repo");
    const seen: number[] = [];
    const countingGuard = guardNamed("counting-guard", (matched) => {
      seen.push(matched.length);
      return { violations: [] };
    });
    const result = runOne(countingGuard, [root], [rootScan(root, files, 2)], project);
    expect(seen).toEqual([2]);
    expect(result?.ok).toBe(true);
    expect(result?.matchedFiles).toBe(2);
  });

  test("violations → guard fails even though the scan was healthy", () => {
    const project = memoryProject({ "/repo/src/a.ts": ONE_FILE });
    const root = repoRoot("solon", "/repo");
    const violatingGuard = guardNamed("violating-guard", () => ({
      violations: [{ file: "/repo/src/a.ts", line: 1, message: "nope" }],
    }));
    const scans = [rootScan(root, ["/repo/src/a.ts"], 1)];
    expect(runOne(violatingGuard, [root], scans, project)?.ok).toBe(false);
  });
});

// notApplicable used to collapse two different silent-green causes
// into one message — no repos in this checkout at all, vs repos present but
// all outside the guard's declared kinds.
describe("runGuards — skipReason distinguishes repos-missing from outside-kinds", () => {
  test("no roots at all → repos-missing", () => {
    const result = runOne(okGuard);
    expect(result?.notApplicable).toBe(true);
    expect(result?.skipReason).toBe("repos-missing");
  });

  test("roots present, none matching the guard's kinds → outside-kinds", () => {
    const result = runOne(okGuard, [repoRoot("solon", "/repo/solon")]);
    expect(result?.notApplicable).toBe(true);
    expect(result?.skipReason).toBe("outside-kinds");
    expect(result?.scanKinds).toEqual(okGuard.scan.kinds);
  });

  test("reportResults prints a distinct message per skip reason", () => {
    const kindedGuard: AstGuard = { ...okGuard, scan: { ...SOURCE_SPEC, kinds: ["app"] } };
    const missingResult = runOne(okGuard);
    const outsideResult = runOne(kindedGuard, [repoRoot("solon", "/repo/solon")]);
    const missingOutput = captureConsole(() => reportResults(missingResult ? [missingResult] : []));
    const outsideOutput = captureConsole(() => reportResults(outsideResult ? [outsideResult] : []));
    expect(missingOutput).toContain("target repos not in checkout");
    expect(outsideOutput).toContain("repo kind outside guard kinds (app)");
  });
});

// A root whose declared sourceRoots hold no .ts/.tsx at all is a floor violation — the manifest promises source, the checkout has none.
describe("runGuards — per-root floor (D4)", () => {
  test("a root with sourceSurface 0 fails the guard and is named in violatingRoots", () => {
    const dark = repoRoot("fake-root", "/repo/dark");
    const lit = repoRoot("other", "/repo/lit");
    const project = memoryProject({ "/repo/lit/src/a.ts": ONE_FILE });
    const scans = [rootScan(dark, [], 0), rootScan(lit, ["/repo/lit/src/a.ts"], 1)];
    const result = runOne(okGuard, [dark, lit], scans, project);
    expect(result?.violatingRoots).toEqual(["fake-root"]);
    expect(result?.ok).toBe(false);
  });

  test("the same root passes once it has real source surface", () => {
    const root = repoRoot("fake-root", "/repo/dark");
    const file = "/repo/dark/src/present.ts";
    const project = memoryProject({ [file]: "export const x = 1;" });
    const result = runOne(okGuard, [root], [rootScan(root, [file], 1)], project);
    expect(result?.violatingRoots).toBeUndefined();
    expect(result?.ok).toBe(true);
  });

  test("a 'tests' scope guard has no floor — sourceSurface 0 does not fail it", () => {
    const root = repoRoot("fake-root", "/repo/dark");
    const testsGuard: AstGuard = {
      ...guardNamed("tests-guard"),
      scan: { scope: "tests", extensions: ["ts"] },
    };
    const scans = [rootScan(root, [], 0)];
    const result = runOne(testsGuard, [root], scans);
    expect(checkRootFloor(testsGuard, scans).violatingRoots).toEqual([]);
    expect(result?.violatingRoots).toBeUndefined();
    expect(result?.ok).toBe(true);
  });
});

describe("reportResults — exit-code is the count of failed guards", () => {
  test("counts thrown and violating guards, ignores passing ones", () => {
    let failed = 0;
    captureConsole(() => {
      failed = reportResults([
        { name: "pass", ok: true, ms: 1 },
        { name: "threw", ok: false, ms: 1, error: "stack" },
        {
          name: "violated",
          ok: false,
          ms: 1,
          outcome: {
            violations: [{ file: "f.ts", line: 1, message: "m" }],
          },
        },
      ]);
    });
    expect(failed).toBe(2);
  });

  test("zero failures → exit 0", () => {
    captureConsole(() => {
      expect(reportResults([{ name: "pass", ok: true, ms: 1 }])).toBe(0);
    });
  });

  test("a dark root is named in the output, not just counted", () => {
    const output = captureConsole(() => {
      reportResults([{ name: "g", ok: false, ms: 1, violatingRoots: ["kumiko-studio"] }]);
    });
    expect(output).toContain("kumiko-studio");
    expect(output).toContain("kumiko.json declares sourceRoots");
  });
});

// A `security: true` guard's own outcome is never the final
// verdict — every finding must clear the injected per-repo baseline first.
describe("runGuards — security guards apply the baseline", () => {
  const hitGuard = (name: string, violationFile?: string): AstGuard => ({
    ...guardNamed(name, () => ({
      violations:
        violationFile === undefined ? [] : [{ file: violationFile, line: 1, message: "hit" }],
    })),
    security: true,
  });

  const frozen =
    (findings: Record<string, Record<string, number>>) => (): SecurityBaselineLoad => ({
      kind: "ok",
      findings,
      hardFail: [],
    });

  // A real solon checkout whose src/present.ts is scanned by `guard`.
  function solonRun(
    guard: (file: string) => AstGuard,
    securityBaseline: () => SecurityBaselineLoad,
    strictSecurityBaseline?: boolean,
  ) {
    const root = rootWithSourceFile("solon");
    const file = join(root.absPath, "src/present.ts");
    const project = memoryProject({ [file]: "export const x = 1;\n" });
    const [result] = runGuards([guard(file)], project, {
      roots: [root],
      scan: fixedScan([rootScan(root, [file], 1)]),
      securityBaseline,
      ...(strictSecurityBaseline !== undefined && { strictSecurityBaseline }),
    });
    return result;
  }
  const hit = (file: string) => hitGuard("sec-guard", file);

  test("a finding under a real root fails despite a frozen baseline for another file", () => {
    const result = solonRun(hit, frozen({ "sec-guard": { "src/other.ts": 1 } }));
    expect(result?.ok).toBe(false);
    expect(result?.frozenFindings).toBe(0);
  });

  test("a baseline covering the finding passes and reports frozenFindings", () => {
    const result = solonRun(hit, frozen({ "sec-guard": { "src/present.ts": 1 } }));
    expect(result?.ok).toBe(true);
    expect(result?.frozenFindings).toBe(1);
  });

  test("growth beyond the baseline fails", () => {
    expect(solonRun(hit, frozen({}))?.ok).toBe(false);
  });

  test("baseline headroom without violations only fails with strictSecurityBaseline", () => {
    const headroom = () => hitGuard("sec-guard-headroom");
    const baseline = frozen({ "sec-guard-headroom": { "src/other.ts": 2 } });
    expect(solonRun(headroom, baseline, true)?.ok).toBe(false);
    expect(solonRun(headroom, baseline)?.ok).toBe(true);
  });

  test("a non-security guard is unaffected by securityBaseline: blocking, no frozenFindings", () => {
    const project = memoryProject({ "/repo/src/a.ts": ONE_FILE });
    const violating = guardNamed("plain-guard", () => ({
      violations: [{ file: "/repo/src/a.ts", line: 1, message: "nope" }],
    }));
    const [result] = runGuards([violating], project, {
      roots: [],
      scan: fixedScan([]),
      securityBaseline: (): never => {
        throw new Error("must not be called for a non-security guard");
      },
    });
    expect(result?.ok).toBe(false);
    expect(result?.frozenFindings).toBeUndefined();
  });
});

// One bin with `guards|ui|checks` subcommands replaced a bin per guard, so
// CI can no longer check "does this binary exist" per guard.
// buildGuardKitInventory is the replacement: a no-scan/no-project read of
// the registration arrays' names.
describe("buildGuardKitInventory — the registration inventory, not a scan", () => {
  test("lists each suite's registered names and totals them", () => {
    const inventory = buildGuardKitInventory({
      guards: [okGuard, throwingGuard],
      uiGuards: [okGuard],
      checks: [{ name: "check-a" }],
    });
    expect(inventory.suites.guards).toEqual({
      count: 2,
      names: ["ok-guard", "throwing-guard"],
    });
    expect(inventory.suites.ui).toEqual({ count: 1, names: ["ok-guard"] });
    expect(inventory.suites.checks).toEqual({ count: 1, names: ["check-a"] });
    expect(inventory.total).toBe(4);
  });

  // The behavior this exists for: a guard dropped from a suite's array must
  // go missing from the inventory too, not stay listed from a stale source.
  test("a guard removed from the registration array is missing from the inventory", () => {
    const withGuards = (guards: AstGuard[]) =>
      buildGuardKitInventory({ guards, uiGuards: [], checks: [] });

    const before = withGuards([okGuard, throwingGuard]);
    expect(before.suites.guards.names).toContain("throwing-guard");

    const after = withGuards([okGuard]);
    expect(after.suites.guards.names).not.toContain("throwing-guard");
    expect(after.suites.guards.count).toBe(1);
    expect(after.total).toBe(before.total - 1);
  });

  test("empty suites report zero counts and empty name lists, not an error", () => {
    const inventory = buildGuardKitInventory({ guards: [], uiGuards: [], checks: [] });
    expect(inventory.suites.guards).toEqual({ count: 0, names: [] });
    expect(inventory.suites.ui).toEqual({ count: 0, names: [] });
    expect(inventory.suites.checks).toEqual({ count: 0, names: [] });
    expect(inventory.total).toBe(0);
  });

  test("carries a non-empty version string", () => {
    const inventory = buildGuardKitInventory({ guards: [], uiGuards: [], checks: [] });
    expect(typeof inventory.version).toBe("string");
    expect(inventory.version.length).toBeGreaterThan(0);
  });
});

describe("explainGuards — per guard and root: source, files, source surface", () => {
  test("lists the resolved repo and per guard the resolved files", () => {
    const local = repoRoot("money-horse", "/ws/money-horse");
    const files = ["/ws/money-horse/src/a.ts", "/ws/money-horse/src/b.ts"];
    const project = memoryProject(Object.fromEntries(files.map((file) => [file, ONE_FILE])));
    const lines = explainGuards([okGuard], project, {
      scan: fixedScan([rootScan(local, files, 2)]),
      resolution: { roots: [{ root: local, source: "local" }] },
    });

    expect(lines).toEqual([
      "Repo: /ws/money-horse",
      "",
      "ok-guard — scope=source ext=ts",
      "  money-horse [local] 2 files (source surface 2)",
    ]);
  });

  test("a guard whose kinds filter excludes the local root says so", () => {
    const local = repoRoot("solon", "/ws/solon", "library");
    const lines = explainGuards([okGuard], emptyProject(), {
      scan: fixedScan([]),
      resolution: { roots: [{ root: local, source: "local" }] },
    });
    expect(lines).toContain("  solon [local] — outside kinds");
  });

  test("no repo found says so instead of printing an empty path", () => {
    const lines = explainGuards([], emptyProject(), {
      resolution: { roots: [] },
    });
    expect(lines[0]).toContain("none found");
  });
});

// Both cases were a silent, green run before — exactly what a
// differently-laid-out external consumer checkout hits — so the runners must
// fail closed instead of reporting success on nothing.
describe("guardKitPreflightError — fail-closed on the two globally-empty cases", () => {
  test("zero resolved roots is an error, independent of guard count", () => {
    expect(guardKitPreflightError(30, 0)).toContain("No repo root resolved");
  });

  test("zero registered guards is an error, given a resolved root", () => {
    expect(guardKitPreflightError(0, 1)).toContain("No guards registered");
  });

  test("a resolved root and a non-empty guard list is not an error", () => {
    expect(guardKitPreflightError(30, 1)).toBeUndefined();
  });
});

describe("printGuardKitBanner — exits(1) on the two globally-empty cases", () => {
  const local = repoRoot("kumiko-framework", "/repo/kumiko-framework");
  const resolved = { roots: [{ root: local, source: "local" as const }] };
  const spies = () => ({
    exit: spyOn(process, "exit").mockImplementation((_code?: number): never => undefined as never),
    errorLog: spyOn(console, "error").mockImplementation(() => undefined),
    log: spyOn(console, "log").mockImplementation(() => undefined),
  });
  let mocked: ReturnType<typeof spies>;
  beforeEach(() => {
    mocked = spies();
  });
  afterEach(() => {
    for (const spy of Object.values(mocked)) spy.mockRestore();
  });

  // Covers that a mocked process.exit does not fall through to the success banner.
  test.each<[string, number, Parameters<typeof printGuardKitBanner>[2]]>([
    ["zero resolved roots", 30, { resolution: { roots: [] } }],
    ["zero registered guards", 0, { resolution: resolved }],
  ])("%s calls process.exit(1) instead of printing the banner", (_name, guardCount, deps) => {
    printGuardKitBanner(guardCount, undefined, deps);
    expect(mocked.exit).toHaveBeenCalledWith(1);
    expect(mocked.log).not.toHaveBeenCalled();
  });

  test("resolved root and guards: no exit, prints version, roots and project size", () => {
    const project = memoryProject({ "/ws/a.ts": ONE_FILE });
    printGuardKitBanner(30, project, { resolution: resolved });
    expect(mocked.exit).not.toHaveBeenCalled();
    const lines = mocked.log.mock.calls.map((call) => String(call[0]));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^kumiko-guards \S+ - 30 guards registered$/);
    expect(lines[1]).toBe("Roots: kumiko-framework (1)");
    expect(lines[2]).toBe("Project: 1 files");
  });
});
