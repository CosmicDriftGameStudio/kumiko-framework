import { describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isSecurityGuard } from "../_lib/guard-kit";
import {
  evaluateSecurity,
  parseAuditReport,
  type RawAuditReport,
  type SecurityException,
} from "../_lib/security-audit";
import { parseSecurityBaseline, SECURITY_BASELINE_FILE } from "../_lib/security-baseline";
import {
  EXPIRY_BLOCK_DAYS,
  findLockfileDir,
  loadSecurityExceptions,
  runSecurityCheck,
} from "../check-security";
import { GUARDS } from "../run-guards";
import { useTempDirs, writeFiles } from "./source-fixtures";

const NOW = Date.parse("2026-10-16T12:00:00Z");
const GHSA = "GHSA-aaaa-bbbb-cccc";
const EXCEPTIONS = "dependency-security-exceptions.json";

const report = (severity: string, pkg = "left-pad"): RawAuditReport => ({
  [pkg]: [{ id: 1, url: `https://github.com/advisories/${GHSA}`, title: "t", severity }],
});
const exception = (overrides: Partial<SecurityException> = {}): SecurityException => ({
  advisory: GHSA,
  package: "left-pad",
  reason: "no fix yet",
  reviewedBy: "Reviewer",
  expires: "2026-12-31",
  source: { file: `/repo/${EXCEPTIONS}`, origin: "repo" },
  ...overrides,
});
const bundled = (expires = "2026-12-31") =>
  exception({ expires, source: { file: `/pkg/${EXCEPTIONS}`, origin: "bundled" } });
const EXPIRED = exception({ expires: "2026-10-01" });
const SOON = exception({ expires: "2026-10-26" });
const LATE = exception();

const tempDir = useTempDirs();
const repoWithLockfile = (files: Record<string, string> = {}) =>
  tempDir("check-security-", { "package.json": '{ "name": "repo" }', "bun.lock": "{}", ...files });

type Check = Parameters<typeof runSecurityCheck>[0];

/** Exit code and log of a blocking run over a repo with a high advisory and no exception. */
async function check(overrides: Partial<Check> = {}) {
  const logSpy = spyOn(console, "log").mockImplementation(() => {});
  try {
    const exitCode = await runSecurityCheck({
      repoRoot: repoWithLockfile(),
      reportOnly: false,
      runAudit: async () => report("high"),
      exceptions: [],
      nowMs: NOW,
      ...overrides,
    });
    return { exitCode, log: logSpy.mock.calls.map((call) => call.join(" ")).join("\n") };
  } finally {
    logSpy.mockRestore();
  }
}
const cleanAudit = async () => ({});
const evaluateHigh = (...exceptions: SecurityException[]) =>
  evaluateSecurity(parseAuditReport(report("high")), exceptions, NOW);

describe("parseAuditReport", () => {
  test("extracts package, severity and the GHSA id from the advisory url", () => {
    expect(parseAuditReport(report("high"))).toEqual([
      {
        package: "left-pad",
        severity: "high",
        advisoryId: "GHSA-AAAA-BBBB-CCCC",
        url: `https://github.com/advisories/${GHSA}`,
        title: "t",
      },
    ]);
  });

  test("entries with an unknown severity are skipped", () => {
    expect(parseAuditReport(report("catastrophic"))).toEqual([]);
  });
});

describe("evaluateSecurity", () => {
  test("critical and high block, moderate warns, low is silent", () => {
    const advisories = ["critical", "high", "moderate", "low"].flatMap((severity) =>
      parseAuditReport(report(severity, `${severity}-pkg`)),
    );
    const result = evaluateSecurity(advisories, [], NOW);
    expect(result.blocking.map((a) => a.package)).toEqual(["critical-pkg", "high-pkg"]);
    expect(result.warnings.map((a) => a.package)).toEqual(["moderate-pkg"]);
    expect(result.counts).toMatchObject({ critical: 1, high: 1, moderate: 1, low: 1 });
  });

  test("a valid exception suppresses a high advisory", () => {
    const result = evaluateHigh(LATE);
    expect(result.blocking).toEqual([]);
    expect(result.suppressed).toHaveLength(1);
  });

  test.each<[string, SecurityException]>([
    ["an expired exception", EXPIRED],
    ["an exception without an expiry", exception({ expires: "" })],
    ["an exception for another package", exception({ package: "right-pad" })],
  ])("%s does not suppress", (_name, granted) => {
    expect(evaluateHigh(granted).blocking).toHaveLength(1);
  });

  test("the latest-expiring active exception is used, whatever comes first", () => {
    const afterExpired = evaluateHigh(EXPIRED, LATE);
    expect(afterExpired.blocking).toEqual([]);
    expect(afterExpired.usedExceptions).toEqual([LATE]);
    expect(evaluateHigh(bundled("2026-10-26"), LATE).usedExceptions).toEqual([LATE]);
  });
});

describe("runSecurityCheck", () => {
  const EXPIRY = "expire within 30 days";
  const UNUSED = "suppressed no advisory";

  test("a high advisory without an exception blocks, --report does not", async () => {
    expect((await check()).exitCode).toBe(1);
    expect((await check({ reportOnly: true })).exitCode).toBe(0);
  });

  test("a clean audit passes", async () => {
    expect((await check({ runAudit: cleanAudit })).exitCode).toBe(0);
  });

  test(`a used exception expiring within ${EXPIRY_BLOCK_DAYS} days blocks`, async () => {
    expect((await check({ exceptions: [SOON] })).exitCode).toBe(1);
  });

  test("an unused exception expiring soon warns without blocking", async () => {
    const other = exception({ advisory: "GHSA-zzzz-zzzz-zzzz", expires: "2026-10-21" });
    for (const unused of [SOON, other]) {
      const { exitCode, log } = await check({ runAudit: cleanAudit, exceptions: [unused] });
      expect(exitCode).toBe(0);
      expect(log).toContain(EXPIRY);
    }
  });

  test.each([false, true])(
    "an unused repo exception warns with package, advisory and file (--report %p)",
    async (reportOnly) => {
      const unused = exception({ advisory: "GHSA-vfj7-8cjw-p6xm", package: "braces" });
      const run = await check({ runAudit: cleanAudit, exceptions: [unused], reportOnly });
      expect(run.exitCode).toBe(0);
      expect(run.log).toContain(UNUSED);
      expect(run.log).toContain(`braces  GHSA-vfj7-8cjw-p6xm  (/repo/${EXCEPTIONS})`);
    },
  );

  test.each<[name: string, overrides: Partial<Check>, exitCode: number, absentWarning: string]>([
    [
      "an early bundled exception behind a later repo one",
      { exceptions: [bundled("2026-10-26"), LATE] },
      0,
      EXPIRY,
    ],
    ["a late used exception before an early one", { exceptions: [bundled(), SOON] }, 0, EXPIRY],
    ["a used repo exception", { exceptions: [LATE] }, 0, UNUSED],
    // Its advisory still occurs, so the message asks for renewal, not removal.
    ["an expired repo exception", { exceptions: [EXPIRED] }, 1, UNUSED],
    ["a repo exception shadowed by a bundled one", { exceptions: [bundled(), LATE] }, 0, UNUSED],
    ["an unused bundled exception", { runAudit: cleanAudit, exceptions: [bundled()] }, 0, UNUSED],
  ])("%s: no misleading warning", async (_name, overrides, exitCode, absentWarning) => {
    const run = await check(overrides);
    expect(run.exitCode).toBe(exitCode);
    expect(run.log).not.toContain(absentWarning);
  });

  test("audits the lockfile directory it found, not the repo root, when they differ", async () => {
    const parent = repoWithLockfile({ "child/readme.md": "" });
    const audited: string[] = [];
    const runAudit = async (dir: string) => {
      audited.push(dir);
      return {};
    };
    await check({ repoRoot: join(parent, "child"), runAudit });
    expect(audited).toEqual([parent]);
  });

  test("a failing audit propagates instead of passing", async () => {
    const runAudit = () => Promise.reject(new Error("bun audit failed"));
    await expect(check({ runAudit })).rejects.toThrow("bun audit failed");
  });
});

test("findLockfileDir prefers the repo root and falls back to an ancestor", () => {
  const parent = repoWithLockfile({ "child/readme.md": "" });
  const child = join(parent, "child");
  expect(findLockfileDir(parent)).toBe(parent);
  expect(findLockfileDir(child)).toBe(parent);
  writeFiles(child, { "bun.lock": "{}" });
  expect(findLockfileDir(child)).toBe(child);
});

describe("loadSecurityExceptions", () => {
  test("the bundled default carries no exception", () => {
    expect(loadSecurityExceptions([])).toEqual([]);
  });

  test("the repo file is merged in, incomplete or undated entries are dropped", () => {
    const undated = exception({ package: "undated", expires: "someday" });
    const exceptions = [LATE, { advisory: "GHSA-x", package: "y" }, undated];
    const repo = repoWithLockfile({ [EXCEPTIONS]: JSON.stringify({ exceptions }) });
    const source = { file: join(repo, EXCEPTIONS), origin: "repo" };
    expect(loadSecurityExceptions([repo])).toEqual([
      expect.objectContaining({ package: "left-pad", advisory: GHSA, source }),
    ]);
  });
});

const COMMITTED_BASELINE = join(import.meta.dirname, "../../../..", SECURITY_BASELINE_FILE);

test.skipIf(!existsSync(COMMITTED_BASELINE))(
  "every hardFail entry of this repo's security baseline names a registered security guard",
  () => {
    const registered = GUARDS.filter(isSecurityGuard).map((guard) => guard.name);
    const baseline = parseSecurityBaseline(JSON.parse(readFileSync(COMMITTED_BASELINE, "utf-8")));
    expect(baseline).toBeDefined();
    expect((baseline?.hardFail ?? []).filter((name) => !registered.includes(name))).toEqual([]);
  },
);
