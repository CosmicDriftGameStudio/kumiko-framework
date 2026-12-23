import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { useTempDirs, writeFiles } from "../../__tests__/source-fixtures";
import {
  applySecurityBaseline,
  buildSecurityBaseline,
  loadSecurityBaseline,
  locateFinding,
  parseSecurityBaseline,
  type SecurityBaselineLoad,
  securityBaselinePath,
} from "../security-baseline";

const tempDir = useTempDirs();
const GUARD = "Direct-Fetch Guard";
const BASELINE_FILE = "/baselines/money-horse.json";
const EMPTY_LOAD = { kind: "ok", findings: {}, hardFail: [] } as const;

const tmpRoot = (name: string) => ({ name, absPath: tempDir("sec-baseline-root-") });
const baselineDir = () => tempDir("sec-baseline-dir-");

function writeRealFile(root: string, relPath: string): string {
  writeFiles(root, { [relPath]: "export {};\n" });
  return join(root, relPath);
}

const document = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  format: 1,
  repo: "money-horse",
  generated: "2026-01-01",
  total: 0,
  findings: {},
  ...overrides,
});

function dirWithBaseline(content: string): string {
  const dir = baselineDir();
  writeFiles(dir, { ".kumiko-security-baseline.json": content });
  return dir;
}

describe("locateFinding", () => {
  test("a relative path resolves against the given cwd", () => {
    const root = tmpRoot("money-horse");
    writeRealFile(root.absPath, "src/a.ts");
    expect(locateFinding("src/a.ts", [root], root.absPath)).toEqual({
      repo: "money-horse",
      relPath: "src/a.ts",
    });
  });

  test("an absolute path under a root resolves regardless of cwd", () => {
    const root = tmpRoot("solon");
    const abs = writeRealFile(root.absPath, "src/b.ts");
    expect(locateFinding(abs, [root], "/somewhere/else")).toEqual({
      repo: "solon",
      relPath: "src/b.ts",
    });
  });

  test("the <scan> misconfiguration-canary pseudo file is never located", () => {
    const root = tmpRoot("solon");
    expect(locateFinding("<scan>", [root], root.absPath)).toBeUndefined();
  });

  test("a path outside every resolved root is undefined", () => {
    const root = tmpRoot("solon");
    const abs = writeRealFile(tmpRoot("elsewhere").absPath, "src/c.ts");
    expect(locateFinding(abs, [root], "/irrelevant")).toBeUndefined();
  });
});

describe("securityBaselinePath", () => {
  test("resolves to <repoDir>/.kumiko-security-baseline.json", () => {
    expect(securityBaselinePath("/tmp/repo")).toBe("/tmp/repo/.kumiko-security-baseline.json");
  });
});

describe("loadSecurityBaseline", () => {
  test.each([
    ["a missing file is fail-closed zero tolerance, not an error", "money-horse"],
    ["accepts a scoped npm package name", "@cosmicdrift/kumiko-guards"],
  ])("%s", (_name, repo) => {
    expect(loadSecurityBaseline(repo, baselineDir())).toEqual(EMPTY_LOAD);
  });

  test("a repo name that isn't a plain or scoped npm package name is invalid, no throw", () => {
    expect(loadSecurityBaseline("../x", baselineDir()).kind).toBe("invalid");
    expect(loadSecurityBaseline("a/../../b", baselineDir()).kind).toBe("invalid");
    const upperCase = loadSecurityBaseline("MoneyHorse", baselineDir());
    expect(upperCase.kind).toBe("invalid");
    if (upperCase.kind === "invalid") {
      expect(upperCase.reason).toContain('repo name "MoneyHorse"');
    }
  });

  const counted = (count: number) =>
    JSON.stringify(document({ total: 1, findings: { [GUARD]: { "src/a.ts": count } } }));
  test.each([
    ["broken JSON", "{ not json"],
    ["a repo field not matching the requested repo", JSON.stringify(document({ repo: "solon" }))],
    ["a negative count", counted(-1)],
    ["a non-integer count", counted(1.5)],
  ])("%s is invalid", (_name, content) => {
    expect(loadSecurityBaseline("money-horse", dirWithBaseline(content)).kind).toBe("invalid");
  });

  test("a valid baseline loads its findings", () => {
    const findings = { [GUARD]: { "src/a.ts": 2 } };
    const dir = dirWithBaseline(JSON.stringify(document({ total: 2, findings })));
    expect(loadSecurityBaseline("money-horse", dir)).toEqual({
      kind: "ok",
      findings,
      hardFail: [],
    });
  });
});

describe("parseSecurityBaseline hardFail", () => {
  test("a valid hardFail array with no findings for those guards parses", () => {
    const parsed = parseSecurityBaseline(document({ hardFail: [GUARD] }));
    expect(parsed?.hardFail).toEqual([GUARD]);
  });

  test("a missing hardFail field parses as undefined", () => {
    expect(parseSecurityBaseline(document())?.hardFail).toBeUndefined();
  });

  test.each<[string, Record<string, unknown>]>([
    ["hardFail that is not an array", { hardFail: GUARD }],
    ["a duplicate guard name in hardFail", { hardFail: [GUARD, GUARD] }],
    [
      "a hardFail guard with current findings entries",
      { hardFail: [GUARD], findings: { [GUARD]: { "src/a.ts": 1 } } },
    ],
  ])("%s is invalid", (_name, overrides) => {
    expect(parseSecurityBaseline(document(overrides))).toBeUndefined();
  });

  test("a hardFail guard with an empty {} findings entry is valid", () => {
    const parsed = parseSecurityBaseline(
      document({ hardFail: [GUARD], findings: { [GUARD]: {} } }),
    );
    expect(parsed?.hardFail).toEqual([GUARD]);
  });
});

const loadFrom =
  (map: Record<string, SecurityBaselineLoad>) =>
  (repo: string): SecurityBaselineLoad =>
    map[repo] ?? EMPTY_LOAD;

const frozenAt = (count: number, file = "src/a.ts", guard = GUARD) =>
  loadFrom({
    "money-horse": { kind: "ok", findings: { [guard]: { [file]: count } }, hardFail: [] },
  });

const invalidLoad = loadFrom({
  "money-horse": { kind: "invalid", file: BASELINE_FILE, reason: "kaputt" },
});

type Hit = { message: string; line?: number; neverFrozen?: boolean };

// A money-horse checkout holding src/a.ts; `apply` reports every hit against that file.
function moneyRepo() {
  const root = tmpRoot("money-horse");
  const file = writeRealFile(root.absPath, "src/a.ts");
  const apply = (hits: Hit[], load: (repo: string) => SecurityBaselineLoad, strict?: boolean) =>
    applySecurityBaseline({
      guardName: GUARD,
      violations: hits.map((hit, i) => ({ file, line: i + 1, ...hit })),
      roots: [root],
      cwd: "/irrelevant",
      load,
      ...(strict !== undefined && { strict }),
    });
  return apply;
}

const RAW = { message: "raw fetch" };
const RAW_A = { message: "raw fetch A" };
const RAW_B = { message: "raw fetch B" };
const PLACEHOLDER = { message: "placeholder reason", neverFrozen: true };

describe("applySecurityBaseline", () => {
  test("(a) a finding with no baseline coverage is blocking", () => {
    const result = moneyRepo()([RAW], loadFrom({}));
    expect(result.blocking).toHaveLength(1);
    expect(result.frozen).toBe(0);
  });

  test("(b) a count equal to the baseline is frozen, not blocking", () => {
    const result = moneyRepo()([RAW], frozenAt(1));
    expect(result.blocking).toHaveLength(0);
    expect(result.frozen).toBe(1);
  });

  test("(c) a count above the baseline blocks every violation of the group, suffixed", () => {
    const result = moneyRepo()([RAW_A, RAW_B], frozenAt(1));
    expect(result.blocking).toHaveLength(2);
    expect(result.blocking[0]?.message).toContain("raw fetch A");
    expect(result.blocking[0]?.message).toContain(
      "security baseline money-horse: allowed=1, current=2",
    );
    expect(result.blocking[1]?.message).toContain("raw fetch B");
  });

  test("(d) a count below the baseline is not blocking and reports the reduction", () => {
    const result = moneyRepo()([RAW], frozenAt(3));
    expect(result.blocking).toHaveLength(0);
    expect(result.frozen).toBe(1);
    expect(result.reduced).toBe(2);
  });

  test("(e) an invalid baseline blocks the repo group plus a baseline-file violation", () => {
    const result = moneyRepo()([RAW], invalidLoad);
    expect(result.blocking).toHaveLength(2);
    expect(result.blocking[0]?.file).toBe(BASELINE_FILE);
    expect(result.blocking[0]?.message).toContain("kaputt");
    expect(result.blocking[1]?.message).toBe("raw fetch");
  });

  test("(f) an unlocatable finding stays blocking", () => {
    const result = applySecurityBaseline({
      guardName: GUARD,
      violations: [{ file: "<scan>", line: 0, message: "misconfigured" }],
      roots: [],
      cwd: "/irrelevant",
      load: loadFrom({}),
    });
    expect(result.blocking).toHaveLength(1);
    expect(result.blocking[0]?.message).toBe("misconfigured");
  });

  test("(g) a neverFrozen finding blocks even when the baseline covers it", () => {
    const result = moneyRepo()([PLACEHOLDER], frozenAt(100));
    expect(result.blocking).toHaveLength(1);
    expect(result.blocking[0]?.message).toBe("placeholder reason");
    expect(result.frozen).toBe(0);
  });

  test("(h) a neverFrozen finding is not counted toward the per-file baseline", () => {
    const result = moneyRepo()([PLACEHOLDER, RAW], frozenAt(1));
    expect(result.blocking).toHaveLength(1);
    expect(result.blocking[0]?.message).toBe("placeholder reason");
    expect(result.frozen).toBe(1);
  });

  test("(i) a guard listed in hardFail blocks every finding of that guard", () => {
    const load = () => ({ kind: "ok" as const, findings: {}, hardFail: [GUARD] });
    const result = moneyRepo()([RAW], load);
    expect(result.blocking).toHaveLength(1);
    expect(result.blocking[0]?.message).toBe(
      "raw fetch (security baseline money-horse: Direct-Fetch Guard finished migrating — no baseline tolerance)",
    );
    expect(result.frozen).toBe(0);
  });
});

describe("applySecurityBaseline strict mode", () => {
  test("baseline 3, current 1: strict blocks as stale; non-strict does not", () => {
    const apply = moneyRepo();
    const strict = apply([RAW], frozenAt(3), true);
    expect(strict.blocking).toHaveLength(1);
    expect(strict.blocking[0]?.message).toBe(
      "Security baseline stale: money-horse/src/a.ts allows 3, found 1 — run `--write-security-baseline` and commit, otherwise the headroom covers new findings.",
    );
    expect(apply([RAW], frozenAt(3)).blocking).toHaveLength(0);
  });

  test("an entry for a repo without any violation: stale in strict only", () => {
    const apply = moneyRepo();
    const strict = apply([], frozenAt(2, "src/x.ts"), true);
    expect(strict.blocking).toHaveLength(1);
    expect(strict.blocking[0]?.message).toContain("allows 2, found 0");
    expect(apply([], frozenAt(2, "src/x.ts")).blocking).toHaveLength(0);
  });

  test("current equals baseline: strict blocking stays empty, frozen unaffected", () => {
    const strict = moneyRepo()([RAW], frozenAt(1), true);
    expect(strict.blocking).toHaveLength(0);
    expect(strict.frozen).toBe(1);
  });

  test("growth beyond the baseline: strict blocks the violations, no extra stale finding", () => {
    const strict = moneyRepo()([RAW_A, RAW_B], frozenAt(1), true);
    expect(strict.blocking).toHaveLength(2);
    expect(strict.blocking.every((v) => !v.message.includes("Security baseline stale"))).toBe(true);
  });

  test("invalid baseline without violations: one baseline-file finding in strict only", () => {
    const apply = moneyRepo();
    const strict = apply([], invalidLoad, true);
    expect(strict.blocking).toHaveLength(1);
    expect(strict.blocking[0]?.file).toBe(BASELINE_FILE);
    expect(apply([], invalidLoad).blocking).toHaveLength(0);
  });

  test("invalid baseline with violations: the baseline-file finding is not reported twice", () => {
    expect(moneyRepo()([RAW], invalidLoad, true).blocking).toHaveLength(2);
  });

  test("an entry under a different guard's name is irrelevant, even with a higher count", () => {
    const strict = moneyRepo()([], frozenAt(5, "src/a.ts", "Other Guard"), true);
    expect(strict.blocking).toHaveLength(0);
  });
});

describe("buildSecurityBaseline", () => {
  const hit = (file: string, line = 1) => ({ file, line, message: "m" });
  // One money-horse file hit once by each of two guards.
  function twoGuards(hardFail: string[]) {
    const money = tmpRoot("money-horse");
    const fileA = writeRealFile(money.absPath, "src/a.ts");
    const results = [GUARD, "Other Guard"].map((guardName) => ({
      guardName,
      violations: [hit(fileA)],
    }));
    return buildSecurityBaseline("money-horse", results, [money], "/irrelevant", hardFail);
  }

  test("counts only the given repo's violations, sorted per file, with a total", () => {
    const money = tmpRoot("money-horse");
    const solon = tmpRoot("solon");
    const fileB = writeRealFile(money.absPath, "src/b.ts");
    const fileA = writeRealFile(money.absPath, "src/a.ts");
    const fileOther = writeRealFile(solon.absPath, "src/x.ts");
    const violations = [hit(fileB), hit(fileB, 2), hit(fileA), hit(fileOther)];
    const baseline = buildSecurityBaseline(
      "money-horse",
      [{ guardName: GUARD, violations }],
      [money, solon],
      "/irrelevant",
    );
    expect(baseline.repo).toBe("money-horse");
    expect(baseline.total).toBe(3);
    expect(baseline.findings).toEqual({ [GUARD]: { "src/a.ts": 1, "src/b.ts": 2 } });
    expect(Object.keys(baseline.findings[GUARD] ?? {})).toEqual(["src/a.ts", "src/b.ts"]);
  });

  test("skips neverFrozen violations", () => {
    const money = tmpRoot("money-horse");
    const fileA = writeRealFile(money.absPath, "src/a.ts");
    const violations = [
      { file: fileA, line: 1, message: "concrete finding" },
      { file: fileA, line: 2, message: "placeholder reason", neverFrozen: true },
    ];
    const baseline = buildSecurityBaseline(
      "money-horse",
      [{ guardName: "Tenant-Escalation Guard", violations }],
      [money],
      "/irrelevant",
    );
    expect(baseline.total).toBe(1);
    expect(baseline.findings).toEqual({ "Tenant-Escalation Guard": { "src/a.ts": 1 } });
  });

  test("hardFail guards' findings are not frozen, and the field is carried over sorted", () => {
    const baseline = twoGuards(["Other Guard", GUARD]);
    expect(baseline.total).toBe(0);
    expect(baseline.findings).toEqual({});
    expect(baseline.hardFail).toEqual([GUARD, "Other Guard"]);
  });

  test("a non-hardFail guard still freezes when the repo has other hardFail guards", () => {
    const baseline = twoGuards([GUARD]);
    expect(baseline.total).toBe(1);
    expect(baseline.findings).toEqual({ "Other Guard": { "src/a.ts": 1 } });
    expect(baseline.hardFail).toEqual([GUARD]);
  });
});
