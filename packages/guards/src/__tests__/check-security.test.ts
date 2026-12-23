import { describe, expect, spyOn, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  evaluateSecurity,
  parseAuditReport,
  type RawAuditReport,
  type SecurityException,
} from "../_lib/security-audit";
import {
  EXPIRY_BLOCK_DAYS,
  findLockfileDir,
  loadSecurityExceptions,
  runSecurityCheck,
} from "../check-security";
import { useTempDirs, writeFiles } from "./source-fixtures";

const NOW = Date.parse("2026-10-16T12:00:00Z");

function report(severity: string, pkg = "left-pad", ghsa = "GHSA-aaaa-bbbb-cccc"): RawAuditReport {
  return {
    [pkg]: [{ id: 1, url: `https://github.com/advisories/${ghsa}`, title: "t", severity }],
  };
}

function securityException(overrides: Partial<SecurityException>): SecurityException {
  return {
    advisory: "GHSA-aaaa-bbbb-cccc",
    package: "left-pad",
    reason: "no fix yet",
    reviewedBy: "Reviewer",
    expires: "2026-12-31",
    source: { file: "/repo/dependency-security-exceptions.json", origin: "repo" },
    ...overrides,
  };
}

const tempDir = useTempDirs();
const repoWithLockfile = () =>
  tempDir("check-security-", {
    "package.json": JSON.stringify({ name: "repo" }),
    "bun.lock": "{}",
  });

type Check = Parameters<typeof runSecurityCheck>[0];

/** A blocking run over a fresh repo with a high advisory and no exception, unless overridden. */
const check = (overrides: Partial<Check> = {}) =>
  runSecurityCheck({
    repoRoot: repoWithLockfile(),
    reportOnly: false,
    runAudit: async () => report("high"),
    exceptions: [],
    nowMs: NOW,
    ...overrides,
  });

const cleanAudit = async () => ({});
const evaluateHigh = (...exceptions: SecurityException[]) =>
  evaluateSecurity(parseAuditReport(report("high")), exceptions, NOW);

const EXPIRED = securityException({ expires: "2026-10-01" });
const SOON = securityException({ expires: "2026-10-26" });
const LATE = securityException({ expires: "2026-12-31" });
const bundled = (overrides: Partial<SecurityException> = {}) =>
  securityException({
    source: { file: "/pkg/dependency-security-exceptions.json", origin: "bundled" },
    ...overrides,
  });

describe("parseAuditReport", () => {
  test("extracts package, severity and the GHSA id from the advisory url", () => {
    expect(parseAuditReport(report("high"))).toEqual([
      {
        package: "left-pad",
        severity: "high",
        advisoryId: "GHSA-AAAA-BBBB-CCCC",
        url: "https://github.com/advisories/GHSA-aaaa-bbbb-cccc",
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
    const advisories = [
      ...parseAuditReport(report("critical", "a", "GHSA-1111-1111-1111")),
      ...parseAuditReport(report("high", "b", "GHSA-2222-2222-2222")),
      ...parseAuditReport(report("moderate", "c", "GHSA-3333-3333-3333")),
      ...parseAuditReport(report("low", "d", "GHSA-4444-4444-4444")),
    ];
    const result = evaluateSecurity(advisories, [], NOW);
    expect(result.blocking.map((a) => a.package)).toEqual(["a", "b"]);
    expect(result.warnings.map((a) => a.package)).toEqual(["c"]);
    expect(result.counts).toMatchObject({ critical: 1, high: 1, moderate: 1, low: 1 });
  });

  test("a valid exception suppresses a high advisory", () => {
    const result = evaluateHigh(securityException({}));
    expect(result.blocking).toEqual([]);
    expect(result.suppressed).toHaveLength(1);
  });

  test.each<[string, SecurityException]>([
    ["an expired exception", EXPIRED],
    ["an exception without an expiry", securityException({ expires: "" })],
    ["an exception for another package", securityException({ package: "right-pad" })],
  ])("%s does not suppress", (_name, exception) => {
    expect(evaluateHigh(exception).blocking).toHaveLength(1);
  });
});

describe("runSecurityCheck", () => {
  test("a high advisory without an exception blocks, --report does not", async () => {
    const repoRoot = repoWithLockfile();
    expect(await check({ repoRoot })).toBe(1);
    expect(await check({ repoRoot, reportOnly: true })).toBe(0);
  });

  test.each<[string, Partial<Check>, number]>([
    ["passes a high advisory covered by a comfortably valid exception", { exceptions: [LATE] }, 0],
    [
      `blocks on a covering exception expiring within ${EXPIRY_BLOCK_DAYS} days`,
      { exceptions: [SOON] },
      1,
    ],
    [
      "does not block on an unused exception expiring soon",
      {
        runAudit: cleanAudit,
        exceptions: [
          securityException({
            advisory: "GHSA-zzzz-zzzz-zzzz",
            package: "other-pkg",
            expires: "2026-10-21",
          }),
        ],
      },
      0,
    ],
    ["passes a clean audit", { runAudit: cleanAudit }, 0],
  ])("%s", async (_name, overrides, exitCode) => {
    expect(await check(overrides)).toBe(exitCode);
  });

  test("an expired earlier exception does not shadow a valid later one for the same advisory", () => {
    const evaluation = evaluateHigh(EXPIRED, LATE);
    expect(evaluation.blocking).toEqual([]);
    expect(evaluation.usedExceptions).toEqual([LATE]);
  });

  test("among active exceptions the latest-expiring one wins, so an early bundled date does not block", async () => {
    const earlyBundled = bundled({ expires: "2026-10-26" });
    expect(evaluateHigh(earlyBundled, LATE).usedExceptions).toEqual([LATE]);
    expect(await check({ exceptions: [earlyBundled, LATE] })).toBe(0);
  });

  describe("unused exception warning", () => {
    async function runAndCaptureLog(
      overrides: Partial<Check>,
    ): Promise<{ exitCode: number; log: string }> {
      const logSpy = spyOn(console, "log").mockImplementation(() => {});
      try {
        const exitCode = await check(overrides);
        return { exitCode, log: logSpy.mock.calls.map((call) => call.join(" ")).join("\n") };
      } finally {
        logSpy.mockRestore();
      }
    }

    test("an unused repo exception warns with package, advisory and file, and does not block", async () => {
      const unused = securityException({ advisory: "GHSA-vfj7-8cjw-p6xm", package: "braces" });
      for (const reportOnly of [false, true]) {
        const { exitCode, log } = await runAndCaptureLog({
          runAudit: cleanAudit,
          exceptions: [unused],
          reportOnly,
        });
        expect(exitCode).toBe(0);
        expect(log).toContain("suppressed no advisory");
        expect(log).toContain(
          "braces  GHSA-vfj7-8cjw-p6xm  (/repo/dependency-security-exceptions.json)",
        );
      }
    });

    test("an unshadowed exception expiring within 30 days still warns", async () => {
      const { exitCode, log } = await runAndCaptureLog({
        runAudit: cleanAudit,
        exceptions: [SOON],
      });
      expect(exitCode).toBe(0);
      expect(log).toContain("expire within 30 days");
    });

    const EXPIRY = "expire within 30 days";
    const UNUSED = "suppressed no advisory";

    // Rows: name, overrides of the blocking default run, exit code, warning that must not appear.
    test.each<[string, Partial<Check>, number, string]>([
      [
        "an early bundled exception shadowed by a later repo one: no 30-day warning",
        { exceptions: [bundled({ expires: "2026-10-26" }), LATE] },
        0,
        EXPIRY,
      ],
      [
        "a late-expiring used exception shadows an early one regardless of order",
        { exceptions: [bundled({ expires: "2026-12-31" }), SOON] },
        0,
        EXPIRY,
      ],
      ["a used repo exception", { exceptions: [securityException({})] }, 0, UNUSED],
      [
        "an expired repo exception whose advisory still occurs asks for renewal, not removal",
        { exceptions: [EXPIRED] },
        1,
        UNUSED,
      ],
      [
        "a repo exception shadowed by a valid bundled one for the same advisory",
        { exceptions: [bundled(), securityException({})] },
        0,
        UNUSED,
      ],
      ["an unused bundled exception", { runAudit: cleanAudit, exceptions: [bundled()] }, 0, UNUSED],
    ])("%s", async (_name, overrides, expectedExit, absent) => {
      const { exitCode, log } = await runAndCaptureLog(overrides);
      expect(exitCode).toBe(expectedExit);
      expect(log).not.toContain(absent);
    });
  });

  test("audits the lockfile directory it found, not the repo root, when they differ", async () => {
    const parent = repoWithLockfile();
    const repo = join(parent, "child");
    mkdirSync(repo, { recursive: true });
    const audited: string[] = [];
    await check({
      repoRoot: repo,
      runAudit: async (dir) => {
        audited.push(dir);
        return {};
      },
    });
    expect(audited).toEqual([parent]);
  });

  test("a failing audit propagates instead of passing", async () => {
    const runAudit = async (): Promise<never> => {
      throw new Error("bun audit failed");
    };
    await expect(check({ runAudit })).rejects.toThrow("bun audit failed");
  });
});

describe("findLockfileDir", () => {
  test("prefers the repo root, falls back to an ancestor, undefined when none", () => {
    const parent = repoWithLockfile();
    const child = join(parent, "child");
    mkdirSync(child, { recursive: true });
    expect(findLockfileDir(parent)).toBe(parent);
    expect(findLockfileDir(child)).toBe(parent);
    writeFiles(child, { "bun.lock": "{}" });
    expect(findLockfileDir(child)).toBe(child);
  });
});

describe("loadSecurityExceptions", () => {
  const EXCEPTIONS = "dependency-security-exceptions.json";
  const repoWith = (...exceptions: object[]) => {
    const repo = repoWithLockfile();
    writeFiles(repo, { [EXCEPTIONS]: JSON.stringify({ exceptions }) });
    return repo;
  };

  test("the bundled default carries no exception and the repo file is merged in", () => {
    expect(loadSecurityExceptions([])).toEqual([]);
    const repo = repoWith(securityException({}), { advisory: "GHSA-x", package: "y" });
    const loaded = loadSecurityExceptions([repo]);
    expect(loaded.map((e) => e.advisory)).toEqual(["GHSA-aaaa-bbbb-cccc"]);
    expect(loaded[0]?.source).toEqual({ file: join(repo, EXCEPTIONS), origin: "repo" });
  });

  test("an exception with an unparsable expiry is dropped", () => {
    const repo = repoWith(securityException({ expires: "someday" }));
    expect(loadSecurityExceptions([repo])).toEqual([]);
  });
});
