import { describe, expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import {
  isPendingEntry,
  isUpgradeJson,
  manualEntryId,
  pendingManualViolations,
  pendingViolations,
  readMarker,
  resolveInstalledVersion,
  resolveKumikoUpgradeBin,
  runKumikoUpgrade,
} from "../guard-upgrade-state";
import { useTempDirs } from "./source-fixtures";

const tempDir = useTempDirs();
const LOCAL_BIN = "node_modules/.bin/kumiko-upgrade";

describe("readMarker", () => {
  const readText = (text: string) =>
    readMarker(tempDir("upgrade-state-", { ".kumiko/upgrade-state.json": text }));
  const read = (marker: object) => readText(JSON.stringify(marker));
  const errorWith = (part: string) => ({ error: expect.stringContaining(part) });
  const FIRST = { id: "a1b2c3d4", version: "0.210.0", title: "First" };

  test.each(["0.211.0", "0.212.0-canary.3"])("returns version %s", (version) => {
    expect(read({ version })).toEqual({ version, pendingManual: [] });
  });

  test("a missing or unreadable marker is an error, the missing one names the fix command", () => {
    expect(readMarker(tempDir("upgrade-state-"))).toEqual(errorWith("kumiko-upgrade --apply"));
    expect(readText("{not json")).toEqual(errorWith("not valid JSON"));
  });

  test.each<[marker: object, error: string]>([
    [{ appliedAt: "2026-01-01" }, '"version"'],
    [{ version: "--dir=/etc" }, '"version"'],
    [
      { version: "0.211.0", pendingManual: [FIRST, "junk"] },
      "malformed pendingManual entry at index 1",
    ],
    [{ version: "0.211.0", pendingManual: "x" }, '"pendingManual" that is not an array'],
  ])("%j is reported as %s", (marker, error) => {
    expect(read(marker)).toEqual(errorWith(error));
  });

  test("a legacy step without id gets the id the CLI derives, so it still blocks", () => {
    const legacy = { version: "0.305.0", title: "legacy entry" };
    const pendingManual = [FIRST, { ...legacy, id: "0.305.0:14a7891a" }];
    const marker = read({ version: "0.211.0", pendingManual: [FIRST, legacy] });
    expect(marker).toEqual({ version: "0.211.0", pendingManual });
    expect(pendingManualViolations(pendingManual)).toHaveLength(2);
  });

  test("manualEntryId keeps the scheme of the framework's upgrade-cli", () => {
    expect(manualEntryId("0.305.0", "legacy entry")).toBe("0.305.0:14a7891a");
  });
});

describe("violations", () => {
  test("no open or pending steps → none", () => {
    expect(pendingManualViolations([])).toEqual([]);
    expect(pendingViolations({ currentVersion: "0.211.0", pending: [] }, "0.211.0")).toEqual([]);
  });

  test("each open step names its id, --resolve --reason and --not-applicable", () => {
    const [first, second, ...rest] = pendingManualViolations([
      { id: "a1b2c3d4", version: "0.210.0", title: "First step" },
      { id: "e5f6a7b8", version: "0.211.0", title: "Second step" },
    ]);
    expect(first?.message).toContain("First step");
    expect(first?.message).toContain("--resolve a1b2c3d4 --reason");
    expect(first?.message).toContain("--not-applicable");
    expect(second?.message).toContain("--resolve e5f6a7b8 --reason");
    expect(rest).toEqual([]);
  });

  test("each pending entry names version, type, title and the fix command", () => {
    const upgrade = {
      currentVersion: "0.205.0",
      installedVersion: "0.211.0",
      pending: [{ version: "0.211.0", type: "breaking", title: "Some breaking change" }],
    };
    const violations = pendingViolations(upgrade, "0.205.0");
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("0.211.0");
    expect(violations[0]?.message).toContain("breaking");
    expect(violations[0]?.message).toContain("Some breaking change");
    expect(violations[0]?.message).toContain("kumiko-upgrade --apply");
  });
});

describe("upgrade JSON", () => {
  test.each<[installedVersion: string | null | undefined, resolved: string]>([
    ["0.215.0", "0.215.0"],
    [undefined, "0.211.0"],
    [null, "0.211.0"],
  ])("installedVersion %p next to currentVersion 0.211.0 → %s", (installedVersion, resolved) => {
    const upgrade = { currentVersion: "0.211.0", installedVersion, pending: [] };
    expect(resolveInstalledVersion(upgrade)).toBe(resolved);
  });

  test("isPendingEntry needs every field", () => {
    expect(isPendingEntry({ version: "0.211.0", type: "breaking", title: "x" })).toBe(true);
    expect(isPendingEntry({ version: "0.211.0", type: "breaking" })).toBe(false);
  });

  test.each<[json: object, valid: boolean]>([
    [{ currentVersion: "0.211.0", pending: [] }, true],
    [{ currentVersion: "0.211.0", pending: "none" }, false],
    [{ currentVersion: "0.211.0", installedVersion: 5, pending: [] }, false],
  ])("isUpgradeJson(%j) → %p", (json, valid) => {
    expect(isUpgradeJson(json)).toBe(valid);
  });
});

describe("kumiko-upgrade binary", () => {
  test("prefers the repo-local node_modules/.bin over a PATH entry", () => {
    const app = tempDir("upgrade-state-", { [LOCAL_BIN]: "#!/bin/sh\n" });
    const pathDir = tempDir("upgrade-state-", { "kumiko-upgrade": "#!/bin/sh\n" });
    const onPath = join(pathDir, "kumiko-upgrade");
    chmodSync(onPath, 0o755);
    expect(resolveKumikoUpgradeBin(app, pathDir)).toBe(join(app, LOCAL_BIN));
    expect(resolveKumikoUpgradeBin(join(pathDir, "nowhere"), pathDir)).toBe(onPath);
  });

  test("a hanging binary is killed after the timeout and reported as a failure", async () => {
    const app = tempDir("upgrade-state-", { [LOCAL_BIN]: "#!/bin/sh\nexec sleep 30\n" });
    chmodSync(join(app, LOCAL_BIN), 0o755);
    const startedAt = Date.now();
    const result = await runKumikoUpgrade("0.1.0", app, 300);
    expect(result).toMatchObject({ ok: false });
    expect("error" in result && result.error).toContain("timed out after 300 ms");
    expect(Date.now() - startedAt).toBeLessThan(10_000);
  });
});
