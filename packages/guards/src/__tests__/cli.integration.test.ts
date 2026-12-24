// Spawns the CLI over whole suites, which exceeds the 5 s unit budget under load. Every run gets a
// one-file fixture repo: scanning the whole checkout exceeded the test budget on CI.
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSecurityGuard } from "../_lib/guard-kit";
import { GUARDS } from "../run-guards";
import { writeRepo } from "./parent-workspace-fixture";
import { runCli } from "./run-cli";

const REPO_NAME = "cli-fixture-repo";

/** Runs the CLI in a new fixture repo; `readRepoFile` reads what it left there. */
async function runInFixtureRepo(
  args: string[],
  inspect: (readRepoFile: (name: string) => string) => void = () => {},
) {
  const repo = mkdtempSync(join(tmpdir(), "cli-fixture-repo-"));
  try {
    writeRepo(repo, { name: REPO_NAME, layout: "flat" });
    const result = await runCli(args, { cwd: repo });
    inspect((name) => readFileSync(join(repo, name), "utf-8"));
    return result;
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

test("licenses with nothing installed fails loudly instead of passing", async () => {
  const { exitCode, stderr } = await runInFixtureRepo(["licenses"]);
  expect(exitCode).toBe(1);
  expect(stderr).toContain("nothing scanned");
});

test("checks runs the repo-checks suite and prints the guard-kit banner once", async () => {
  const { exitCode, stdout } = await runInFixtureRepo(["checks"]);
  // The fixture has no file for the real-provider-isolation check, which reports that as a failure.
  expect(exitCode).toBe(1);
  expect(stdout).toContain("✗ Real-Provider-Isolation Guard");
  expect(stdout).toContain("kumiko-guards");
  expect(stdout.split("guards registered")).toHaveLength(2);
});

test.each(["ui", "guards"])("%s with no args runs its whole suite and exits 0", async (suite) => {
  const { exitCode, stdout } = await runInFixtureRepo([suite]);
  expect(exitCode).toBe(0);
  expect(stdout).toContain("guards registered");
  expect(stdout).not.toContain("✗");
});

test("guards --explain explains through the bin instead of running the checks", async () => {
  const { exitCode, stdout } = await runInFixtureRepo(["guards", "--explain"]);
  expect(exitCode).toBe(0);
  expect(stdout).toContain("Repo:");
  expect(stdout).not.toContain("guards registered");
});

test("guards --strict-security-baseline runs only the security guards through the bin", async () => {
  const securityGuardCount = GUARDS.filter(isSecurityGuard).length;
  expect(securityGuardCount).toBeGreaterThan(0);
  expect(securityGuardCount).toBeLessThan(GUARDS.length);
  const { stdout } = await runInFixtureRepo(["guards", "--strict-security-baseline"]);
  expect(stdout).toContain(`${securityGuardCount} guards registered`);
});

test("guards --write-security-baseline writes the baseline of the repo through the bin", async () => {
  let baseline: unknown;
  const { exitCode, stdout } = await runInFixtureRepo(
    ["guards", "--write-security-baseline"],
    (readRepoFile) => {
      baseline = JSON.parse(readRepoFile(".kumiko-security-baseline.json"));
    },
  );
  expect(exitCode).toBe(0);
  expect(stdout).toContain("Security baseline written");
  expect(baseline).toMatchObject({ repo: REPO_NAME, format: 1 });
});
