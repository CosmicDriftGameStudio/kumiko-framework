import { describe, expect, spyOn, test } from "bun:test";
import {
  findExpiringSoon,
  isExceptionValid,
  loadExceptionEntries,
  matchesPackageName,
} from "../_lib/dependency-exceptions";
import type { InstalledPackage } from "../_lib/installed-packages";
import {
  findMajorLagWarning,
  interpretDeprecationLookup,
  type LatestRelease,
  type RegistryClient,
} from "../_lib/npm-registry";
import {
  evaluateLicenses,
  type LicenseException,
  loadLicenseExceptions,
  runLicenseCheck,
} from "../check-licenses";
import {
  findDeprecatedPackages,
  isDeclaredInstall,
  runOutdatedCheck,
  selectDirectInstalledPackages,
} from "../check-outdated";
import { useTempDirs } from "./source-fixtures";

const NOW = Date.parse("2026-10-16T12:00:00Z");
const tempDir = useTempDirs();

const pkg = (name: string, license: string | null, version = "1.0.0"): InstalledPackage => ({
  name,
  version,
  license,
  path: `/nm/${name}/package.json`,
});

describe("dependency exceptions", () => {
  const FILENAME = "dependency-test-exceptions.json";
  const folderWith = (...exceptions: unknown[]) =>
    tempDir("dependency-exceptions-", { [FILENAME]: JSON.stringify({ exceptions }) });
  const load = (roots: string[], bundledDir = tempDir("dependency-exceptions-")) =>
    loadExceptionEntries({
      filename: FILENAME,
      roots,
      parse: (field) => ({ package: field("package"), reason: field("reason") }),
      bundledDir,
    }).map((entry) => entry.package);
  const BUNDLED = { package: "bundled-pkg", reason: "default" };

  test("the bundled defaults come first, then the entries of every root", () => {
    const roots = [
      folderWith({ package: "a", reason: "r" }),
      folderWith({ package: "b", reason: "r" }),
    ];
    expect(load(roots, folderWith(BUNDLED))).toEqual(["bundled-pkg", "a", "b"]);
  });

  test("a missing or unreadable repo file leaves the bundled defaults alone", () => {
    const unreadable = tempDir("dependency-exceptions-", { [FILENAME]: "{ not json" });
    expect(load([tempDir("dependency-exceptions-")], folderWith(BUNDLED))).toEqual(["bundled-pkg"]);
    expect(load([unreadable], folderWith(BUNDLED))).toEqual(["bundled-pkg"]);
  });

  test("an entry with a missing or blank required field is dropped, its siblings survive", () => {
    const blank = { package: "blank-reason", reason: "  " };
    const repo = folderWith(
      { package: "no-reason" },
      blank,
      { package: "ok", reason: "r" },
      "junk",
    );
    expect(load([repo])).toEqual(["ok"]);
  });

  test.each<[name: string, expires: string | undefined, valid: boolean, expired: boolean]>([
    ["yesterday is expired", "2026-10-15", false, true],
    ["today holds through the end of the day", "2026-10-16", true, false],
    ["an unparsable date is invalid but not expired", "soon", false, false],
    ["no expiry is valid", undefined, true, false],
  ])("expires: %s", (_name, expires, valid, expired) => {
    expect(isExceptionValid(expires, NOW)).toEqual({ valid, expired });
  });

  test("findExpiringSoon flags only what is inside the window and has not expired yet", () => {
    const items = [
      { id: "expired", expires: "2026-10-01" },
      { id: "in-10-days", expires: "2026-10-26" },
      { id: "in-20-days", expires: "2026-11-05" },
      { id: "in-90-days", expires: "2027-01-14" },
    ];
    const idsWithin = (days: number) => findExpiringSoon(items, days, NOW).map((item) => item.id);
    expect(idsWithin(14)).toEqual(["in-10-days"]);
    expect(idsWithin(30)).toEqual(["in-10-days", "in-20-days"]);
  });

  test.each([
    ["lightningcss-*", "lightningcss-darwin-arm64", true],
    ["lightningcss", "lightningcss-darwin-arm64", false],
    ["*", "anything", false],
  ])("pattern %s against %s: %p", (pattern, name, matches) => {
    expect(matchesPackageName(pattern, name)).toBe(matches);
  });
});

describe("license check", () => {
  const exception = (overrides: Partial<LicenseException> = {}): LicenseException => ({
    package: "x",
    version: "*",
    license: "MPL-2.0",
    reason: "reviewed",
    reviewedBy: "Reviewer",
    expires: "2027-01-01",
    ...overrides,
  });
  const blockedNames = (packages: InstalledPackage[], exceptions: LicenseException[] = []) =>
    evaluateLicenses(packages, exceptions, NOW).blocked.map((entry) => entry.pkg.name);

  test("without exceptions allowlisted licenses pass, everything else blocks", () => {
    const passing = [pkg("a", "MIT"), pkg("b", "Apache-2.0"), pkg("best-of", "(GPL-3.0 OR MIT)")];
    const blocked = [
      pkg("gpl", "GPL-3.0"),
      pkg("busl", "BUSL-1.1"),
      pkg("unknown", "Custom-1.0"),
      pkg("missing", null),
      pkg("all-of", "MIT AND GPL-3.0"),
      pkg("gray-zone", "MPL-2.0"),
    ];
    expect(blockedNames([...passing, ...blocked])).toEqual(blocked.map((entry) => entry.name));
  });

  const EXPIRED = exception({ expires: "2026-10-01" });
  const RANGED = exception({ version: "^1.0.0" });

  test.each<[name: string, installed: InstalledPackage, exceptions: LicenseException[]]>([
    ["the package", pkg("x", "MPL-2.0"), [exception()]],
    ["a family by wildcard", pkg("bin-linux", "MPL-2.0"), [exception({ package: "bin-*" })]],
    [
      "a package when renewed next to an expired bundled one",
      pkg("x", "MPL-2.0"),
      [EXPIRED, exception()],
    ],
    ["a package without a license", pkg("x", null), [exception()]],
    ["a version inside the range", pkg("x", "MPL-2.0", "1.4.2"), [RANGED]],
  ])("an exception covers %s", (_name, installed, exceptions) => {
    expect(blockedNames([installed], exceptions)).toEqual([]);
  });

  test.each<[name: string, installed: InstalledPackage, granted: LicenseException]>([
    ["once expired", pkg("x", "MPL-2.0"), EXPIRED],
    ["after the license changed", pkg("x", "GPL-3.0"), exception()],
    ["for a version outside the range", pkg("x", "MPL-2.0", "9.0.0"), RANGED],
  ])("an exception does not cover %s", (_name, installed, granted) => {
    expect(blockedNames([installed], [granted])).toEqual(["x"]);
  });

  test("framework transitives pass with only the bundled exceptions", () => {
    const transitives = [
      pkg("caniuse-lite", "CC-BY-4.0"),
      pkg("slick", "MIT http://mootools.net/license.txt"),
      pkg("@fontsource/inter", "OFL-1.1"),
      pkg("@fontsource-variable/inter", "OFL-1.1"),
      pkg("@img/sharp-libvips-darwin-arm64", "LGPL-3.0-or-later"),
    ];
    expect(blockedNames(transitives, loadLicenseExceptions([]))).toEqual([]);
  });

  test.each<[name: string, packages: InstalledPackage[], strict: number, reportOnly: number]>([
    ["no installed packages is a loud failure", [], 1, 1],
    ["a blocked package fails, except with --report", [pkg("gpl", "GPL-3.0")], 1, 0],
    ["clean packages pass", [pkg("ok", "MIT")], 0, 0],
  ])("exit code: %s", (_name, packages, strict, reportOnly) => {
    const base = { repoRoot: "/nowhere", packages, exceptions: [], nowMs: NOW };
    expect(runLicenseCheck({ ...base, reportOnly: false })).toBe(strict);
    expect(runLicenseCheck({ ...base, reportOnly: true })).toBe(reportOnly);
  });

  test("the repo's own file is merged with the bundled defaults", () => {
    const own = JSON.stringify({ exceptions: [exception({ package: "repo-only-pkg" })] });
    const repo = tempDir("license-exceptions-", { "dependency-license-exceptions.json": own });
    const names = loadLicenseExceptions([repo]).map((entry) => entry.package);
    expect(names).toContain("repo-only-pkg");
    expect(names).toContain("lightningcss");
  });

  test("bundled defaults carry reason, reviewer and expiry on every entry", () => {
    const bundled = loadLicenseExceptions([]);
    expect(bundled).toHaveLength(12);
    const incomplete = bundled.filter(
      (entry) => !entry.reason || !entry.reviewedBy || Number.isNaN(Date.parse(entry.expires)),
    );
    expect(incomplete).toEqual([]);
  });
});

describe("outdated check: which installs are direct dependencies", () => {
  // Regression: uuid@8.3.2 under exceljs/node_modules was reported as a direct
  // dependency although the workspace declares uuid@^14.0.0.
  test.each([
    ["8.3.2", "^14.0.0", false],
    ["14.2.0", "^14.0.0", true],
    ["2.0.0", ">=1.0.0", true],
    // Not a comparable range, so the install is kept.
    ["14.0.0", "workspace:*", true],
    ["14.0.0", "catalog:", true],
    ["1.0.0", "latest", true],
  ])("%s declared as %s: %p", (version, spec, declared) => {
    expect(isDeclaredInstall(version, spec)).toBe(declared);
  });

  test.each<
    [name: string, installed: string[], specs: string[], pin: string | undefined, kept: string[]]
  >([
    [
      "the sole install although pinned below the range",
      ["19.2.6"],
      ["^19.2.8"],
      undefined,
      ["19.2.6"],
    ],
    ["only the matching install", ["8.3.2", "14.0.1"], ["^14.0.0"], undefined, ["14.0.1"]],
    ["any declared spec", ["3.1.0", "4.1.0"], ["^3.0.0", "^4.0.0"], undefined, ["3.1.0", "4.1.0"]],
    ["the override pin outside the range", ["13.0.0", "3.4.0"], ["^14.0.0"], "13.0.0", ["13.0.0"]],
    [
      "all without match or override",
      ["13.0.0", "3.4.0"],
      ["^14.0.0"],
      undefined,
      ["13.0.0", "3.4.0"],
    ],
    ["all if none meets the pin", ["12.0.0", "3.4.0"], ["^14.0.0"], "13.0.0", ["12.0.0", "3.4.0"]],
  ])("keeps %s", (_name, installed, specs, pin, kept) => {
    const selected = selectDirectInstalledPackages(
      installed.map((version) => ({ name: "lib", version })),
      new Map([["lib", specs]]),
      pin === undefined ? undefined : new Map([["lib", pin]]),
    );
    expect(selected).toEqual(kept.map((version) => ({ name: "lib", version })));
  });
});

describe("outdated check: registry answers", () => {
  const RELEASE: LatestRelease = { version: "5.0.0", publishedAt: "2020-01-01T00:00:00.000Z" };

  test("warns when a newer major has been out for more than the lag window", () => {
    expect(findMajorLagWarning("example", "4.2.0", RELEASE, 12, NOW)).toEqual({
      name: "example",
      current: "4.2.0",
      latest: "5.0.0",
      latestPublished: "2020-01-01T00:00:00.000Z",
    });
  });

  test.each<[string, string, LatestRelease, number]>([
    ["the latest major", "5.1.0", RELEASE, NOW],
    ["a fresh release", "4.2.0", RELEASE, Date.parse("2020-03-01T00:00:00Z")],
    ["an unparsable publish date", "4.2.0", { version: "5.0.0", publishedAt: "soon" }, NOW],
  ])("silent for %s", (_name, current, latest, at) => {
    expect(findMajorLagWarning("example", current, latest, 12, at)).toBeNull();
  });

  test("a deprecation string is a finding", () => {
    const lookup = interpretDeprecationLookup({ ok: true, exitCode: 0, value: "use other" });
    expect(lookup).toEqual({ kind: "deprecated", message: "use other" });
  });

  test("bun info's 'Property not found' answer means the version is not deprecated", () => {
    const value = { error: "Property not found", version: "zod@4.1.0", property: "deprecated" };
    expect(interpretDeprecationLookup({ ok: true, exitCode: 1, value })).toEqual({
      kind: "current",
    });
  });

  test("no registry answer is unknown with the reason, never 'not deprecated'", () => {
    const reason = "ConnectionRefused: view request failed";
    expect(interpretDeprecationLookup({ ok: false, reason })).toEqual({ kind: "unknown", reason });
  });
});

describe("outdated check: deprecated packages", () => {
  /** Answers old@1.0.0 as deprecated, `unreachable` as unknown, everything else as current. */
  const fakeRegistry = (...unreachable: string[]): RegistryClient => ({
    deprecation: async (name, version) => {
      const key = `${name}@${version}`;
      if (unreachable.includes(key)) return { kind: "unknown", reason: "ConnectionRefused" };
      if (key === "old@1.0.0") return { kind: "deprecated", message: "gone" };
      return { kind: "current" };
    },
    latestRelease: async () => null,
  });

  test("reports deprecated versions and keeps unanswered lookups apart from clean ones", async () => {
    const installed = [
      { name: "old", version: "1.0.0" },
      { name: "old", version: "2.0.0" },
      { name: "fine", version: "1.0.0" },
      { name: "offline", version: "1.0.0" },
    ];
    expect(await findDeprecatedPackages(installed, fakeRegistry("offline@1.0.0"))).toEqual({
      deprecated: [{ name: "old", version: "1.0.0", message: "gone" }],
      unresolved: [{ name: "offline", version: "1.0.0", reason: "ConnectionRefused" }],
    });
  });

  test("no installed packages is a loud failure", async () => {
    const run = runOutdatedCheck({ repoRoot: "/nowhere", reportMode: false, installed: [] });
    expect(await run).toBe(1);
  });

  test("a deprecated package that is not a direct dependency is not blocking", async () => {
    const installed = [pkg("old", "MIT")];
    const options = { repoRoot: "/nowhere", reportMode: false, installed };
    expect(await runOutdatedCheck({ ...options, registry: fakeRegistry() })).toBe(0);
  });

  async function runWithUnreachable(...unreachable: string[]) {
    const log = spyOn(console, "log").mockImplementation(() => {});
    const error = spyOn(console, "error").mockImplementation(() => {});
    const dependencies = { alpha: "^1.0.0", beta: "^2.0.0" };
    try {
      const exitCode = await runOutdatedCheck({
        repoRoot: tempDir("outdated-unknown-", {
          "package.json": JSON.stringify({ name: "fixture", dependencies }),
        }),
        reportMode: false,
        installed: [pkg("alpha", "MIT"), pkg("beta", "MIT", "2.0.0")],
        registry: fakeRegistry(...unreachable),
      });
      const output = [...log.mock.calls, ...error.mock.calls].flat().join("\n");
      return { exitCode, output };
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  }

  test("a partial registry gap warns with the reason and does not claim a clean result", async () => {
    const { exitCode, output } = await runWithUnreachable("beta@2.0.0");
    expect(exitCode).toBe(0);
    expect(output).toContain("deprecation status UNKNOWN for 1 of 2 direct dependencies");
    expect(output).toContain("beta@2.0.0  — ConnectionRefused");
    expect(output).not.toContain("No deprecated direct dependencies found");
  });

  test("an unreachable registry for every direct dependency fails the check", async () => {
    const { exitCode, output } = await runWithUnreachable("alpha@1.0.0", "beta@2.0.0");
    expect(exitCode).toBe(1);
    expect(output).toContain("nothing checked");
    expect(output).not.toContain("No deprecated direct dependencies found");
  });
});
