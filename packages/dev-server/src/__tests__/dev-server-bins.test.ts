// The command-line programs of the dev server and the small pieces they are made of.

import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { runSchemaCli } from "@cosmicdrift/kumiko-framework/schema-cli";
import { createCrashTracker } from "../crash-tracker.ts";
import { resolveFrameworkVersion } from "../framework-version.ts";
import { renderWelcomeBanner } from "../welcome-banner.ts";
import { devServers, runProcess } from "./dev-server-stage.ts";

const PACKAGE_DIR = join(import.meta.dir, "../..");

const { folder } = devServers();

// kumiko-build and kumiko-dev once took the flag for a path and started their real work.
describe("a bin asked for help prints its usage, exits 0 and creates no file", () => {
  test.each([
    ["kumiko-build.ts", "--help", "Usage: kumiko-build"],
    ["kumiko-build.ts", "-h", "Usage: kumiko-build"],
    ["kumiko-dev.ts", "--help", "Usage: kumiko-dev"],
    ["kumiko-dev.ts", "-h", "Usage: kumiko-dev"],
    ["kumiko-init-deploy.ts", "--help", "Usage: kumiko-init-deploy"],
    ["kumiko-init-deploy.ts", "-h", "Usage: kumiko-init-deploy"],
    ["kumiko-upgrade.ts", "--help", "kumiko-upgrade [--from <version>]"],
    ["kumiko-upgrade.ts", "-h", "kumiko-upgrade [--from <version>]"],
    ["kumiko-schema.ts", "--help", "Subcommands:"],
  ])("%s %s", async (file, flag, usage) => {
    const cwd = folder({ "package.json": { name: "@acme/help-probe" } });
    const { stdout, code } = await runProcess(["bun", join(PACKAGE_DIR, "bin", file), flag], {
      cwd,
    });
    expect(code).toBe(0);
    expect(stdout).toContain(usage);
    expect(readdirSync(cwd)).toEqual(["package.json"]);
  });

  test("kumiko-schema -h, through the function the bin calls", async () => {
    const cwd = folder({ "package.json": { name: "@acme/help-probe" } });
    const lines: string[] = [];
    const sink = (line: string) => lines.push(line);
    expect(await runSchemaCli(["-h"], cwd, { log: sink, err: sink })).toBe(0);
    expect(lines.join("\n")).toContain("Subcommands:");
    expect(readdirSync(cwd)).toEqual(["package.json"]);
  });
});

// Decides whether kumiko-dev starts the server again or gives up.
describe("createCrashTracker", () => {
  test.each([
    ["one more than maxCrashes is too many", 3, [0, 1, 2, 3], [true, true, true, false], 4],
    ["old crashes leave the window", 2, [0, 500, 1500], [true, true, true], 2],
    ["several old crashes leave at once", 5, [0, 0, 2000], [true, true, true], 1],
    ["a crash exactly windowMs ago still counts", 2, [0, 1000], [true, true], 2],
    ["and can be the one too many", 2, [0, 1000, 1000], [true, true, false], 3],
    ["crashes at the same time count one by one", 2, [500, 500, 500], [true, true, false], 3],
    ["waiting resets the limit", 2, [0, 100, 200, 2000], [true, true, false, true], 1],
    ["maxCrashes 1 allows one per window", 1, [0, 500, 1600], [true, false, true], 1],
  ])("%s", (_case, maxCrashes, crashes, mayRestart, countAtLastCrash) => {
    const tracker = createCrashTracker({ maxCrashes, windowMs: 1000 });
    expect(crashes.map((at) => tracker.noteCrash(at))).toEqual(mayRestart);
    expect(tracker.crashCountInWindow(crashes.at(-1) ?? 0)).toBe(countAtLastCrash);
  });

  test("a wider window keeps older crashes", () => {
    const tracker = createCrashTracker({ maxCrashes: 2, windowMs: 10_000 });
    expect([0, 5000, 9000].map((at) => tracker.noteCrash(at))).toEqual([true, true, false]);
  });

  test("the count drops old crashes without a new crash, also when asked twice", () => {
    const tracker = createCrashTracker({ maxCrashes: 5, windowMs: 1000 });
    tracker.noteCrash(0);
    tracker.noteCrash(100);
    expect(tracker.crashCountInWindow(2000)).toBe(0);
    expect(tracker.crashCountInWindow(2000)).toBe(0);
  });
});

describe("resolveFrameworkVersion", () => {
  test("is the exact version of this package", async () => {
    const own: { version: string } = await Bun.file(join(PACKAGE_DIR, "package.json")).json();
    expect(resolveFrameworkVersion()).toBe(own.version);
  });

  test("skips corrupt and foreign package.json files on the way up", () => {
    const dir = folder({
      "package.json": { name: "@cosmicdrift/kumiko-dev-server", version: "1.2.3" },
      "a/package.json": { name: "other", version: "9.9.9" },
      "a/b/package.json": "{ not json",
    });
    expect(resolveFrameworkVersion(join(dir, "a/b"))).toBe("1.2.3");
  });

  test("ignores a dev-server manifest without a version", () => {
    const dir = folder({
      "package.json": { name: "@cosmicdrift/kumiko-dev-server" },
      "a/b/index.ts": "",
    });
    expect(resolveFrameworkVersion(join(dir, "a/b"))).toBeUndefined();
  });
});

describe("renderWelcomeBanner", () => {
  const url = "http://localhost:3000";

  test("shows the address, the admin login, the features folder and the docs", () => {
    const admin = { email: "admin@demo.test", password: "changeme" };
    const banner = renderWelcomeBanner({ url, admin });
    expect(banner).toContain(url);
    expect(banner).toContain("admin@demo.test");
    expect(banner).toContain("changeme");
    expect(banner).toContain("src/features/");
    expect(banner).toContain("docs.kumiko.rocks");
  });

  test("all rows of the box have the same width", () => {
    const rows = renderWelcomeBanner({ url, admin: { email: "a@b.c", password: "x" } }).split("\n");
    expect(new Set(rows.map((row) => [...row].length)).size).toBe(1);
  });

  test("leaves the login out without an admin", () => {
    const banner = renderWelcomeBanner({ url });
    expect(banner).toContain(url);
    expect(banner).not.toContain("Login:");
  });

  test("takes another features folder and docs address", () => {
    const docsUrl = "https://internal.example.com/dev";
    const banner = renderWelcomeBanner({ url, featuresDir: "app/modules/", docsUrl });
    expect(banner).toContain("app/modules/");
    expect(banner).toContain("internal.example.com/dev");
  });
});
