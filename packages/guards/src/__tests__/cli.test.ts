import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GUARDS } from "../run-guards";
import { REPO_CHECKS } from "../run-repo-checks";
import { UI_GUARDS } from "../run-ui-guards";
import { runCli } from "./run-cli";

const SECURITY_FLAGS = ["--write-security-baseline", "--strict-security-baseline"];
const unknown = (subcommand: string, arg: string) => `Unknown argument for "${subcommand}": ${arg}`;

describe("cli.ts — real process runs, no mocks", () => {
  // Nothing may be silently ignored: a single-dash typo would run a non-strict guard pass.
  test.each<[string[], string[]]>([
    [["nonsense"], ["guards", "ui", "checks"]],
    [
      ["list", "--nope"],
      ["Unknown argument", "(none)"],
    ],
    [["licenses", "--nope"], ["Unknown argument"]],
    [["security", "--nope"], ["Unknown argument"]],
    [["outdated", "--nope"], ["Unknown argument"]],
    [
      ["guards", "--bogus"],
      [unknown("guards", "--bogus"), "--explain", ...SECURITY_FLAGS],
    ],
    [
      ["guards", "-strict-security-baseline"],
      [unknown("guards", "-strict-security-baseline"), "--strict-security-baseline"],
    ],
    [["guards", "foo"], [unknown("guards", "foo")]],
    [
      ["ui", "--bogus"],
      [unknown("ui", "--bogus"), "(none)"],
    ],
    [
      ["checks", "--bogus"],
      [unknown("checks", "--bogus"), "--write-baseline"],
    ],
  ])("%j exits 1 and explains it on stderr", async (argv, reasons) => {
    const { exitCode, stdout, stderr } = await runCli(argv);
    expect({ exitCode, stdout }).toEqual({ exitCode: 1, stdout: "" });
    expect(reasons.filter((reason) => !stderr.includes(reason))).toEqual([]);
  });

  test.each([
    ["--help", "licenses [--report]"],
    ["--help", "security [--report]"],
    ["--help", "outdated [--report]"],
    ["guards --help", "Usage: kumiko-guards"],
  ])("%s prints %j and exits 0", async (args, text) => {
    const { exitCode, stdout, stderr } = await runCli(args.split(" "));
    expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
    expect(stdout).toContain(text);
  });

  test("list prints the registration inventory as JSON, without running any suite", async () => {
    const { exitCode, stdout, stderr } = await runCli(["list"]);
    const manifest = readFileSync(join(import.meta.dir, "..", "..", "package.json"), "utf8");
    const suite = (entries: readonly { name: string }[]) => ({
      count: entries.length,
      names: entries.map((entry) => entry.name),
    });
    const sizes = [GUARDS.length, UI_GUARDS.length, REPO_CHECKS.length];

    expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
    expect(Math.min(...sizes)).toBeGreaterThan(0);
    expect(JSON.parse(stdout)).toMatchObject({
      version: JSON.parse(manifest).version,
      suites: { guards: suite(GUARDS), ui: suite(UI_GUARDS), checks: suite(REPO_CHECKS) },
      total: sizes.reduce((sum, size) => sum + size),
    });
  });
});
