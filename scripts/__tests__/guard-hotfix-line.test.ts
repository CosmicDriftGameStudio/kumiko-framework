import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = fileURLToPath(new URL("..", import.meta.url));

const NPM_STUB = `#!/usr/bin/env bash
if [ "$1" = "view" ] && [ "$3" = "dist-tags.latest" ]; then
  if [ -n "\${STUB_LOOKUP_FAILS:-}" ]; then
    echo "npm error code E503" >&2
    exit 1
  fi
  if [ -n "\${STUB_LATEST:-}" ]; then echo "$STUB_LATEST"; fi
  exit 0
fi
exit 1
`;

let stubDir = "";
let repoDir = "";

function setVersion(version: string): void {
  writeFileSync(join(repoDir, "packages/framework/package.json"), JSON.stringify({ name: "@cosmicdrift/kumiko-framework", version }));
}

function runGuard(branch: string, env: Record<string, string>) {
  const result = Bun.spawnSync(["bash", "scripts/guard-hotfix-line.sh", branch], {
    cwd: repoDir,
    env: { PATH: `${stubDir}:${process.env["PATH"] ?? ""}`, HOME: process.env["HOME"] ?? "", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: result.exitCode, output: `${result.stdout.toString()}${result.stderr.toString()}` };
}

beforeAll(() => {
  stubDir = mkdtempSync(join(tmpdir(), "guard-hotfix-stubs-"));
  writeFileSync(join(stubDir, "npm"), NPM_STUB, { mode: 0o755 });
  repoDir = mkdtempSync(join(tmpdir(), "guard-hotfix-repo-"));
  mkdirSync(join(repoDir, "scripts"));
  mkdirSync(join(repoDir, "packages/framework"), { recursive: true });
  copyFileSync(join(SCRIPTS_DIR, "guard-hotfix-line.sh"), join(repoDir, "scripts", "guard-hotfix-line.sh"));
});

afterAll(() => {
  rmSync(stubDir, { recursive: true, force: true });
  rmSync(repoDir, { recursive: true, force: true });
});

describe("guard-hotfix-line.sh", () => {
  test("same line on branch, package and npm latest passes", () => {
    setVersion("0.429.1");
    const result = runGuard("release/0.429", { STUB_LATEST: "0.429.0" });
    expect(result.code).toBe(0);
  });

  test("npm latest already on a newer line aborts", () => {
    setVersion("0.429.1");
    const result = runGuard("release/0.429", { STUB_LATEST: "0.430.0" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("::error::npm latest is 0.430.0");
  });

  test.each(["main", "release/0.429.1", "release/1.0", "feat/release/0.429", ""])("branch name %p is rejected", (branch) => {
    setVersion("0.429.1");
    const result = runGuard(branch, { STUB_LATEST: "0.429.0" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("::error::Hotfix branch must be named release/0.X");
  });

  test("a branch cut from an older tag than latest on the same line aborts", () => {
    setVersion("0.430.0");
    const result = runGuard("release/0.430", { STUB_LATEST: "0.430.1" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("is older than npm latest 0.430.1");
  });

  test("the version npm latest already names passes", () => {
    setVersion("0.430.1");
    expect(runGuard("release/0.430", { STUB_LATEST: "0.430.1" }).code).toBe(0);
  });

  test("package version on another line than the branch aborts", () => {
    setVersion("0.430.1");
    const result = runGuard("release/0.429", { STUB_LATEST: "0.429.0" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("is not on the 0.429 line");
  });

  test("a failing npm lookup aborts", () => {
    setVersion("0.429.1");
    const result = runGuard("release/0.429", { STUB_LOOKUP_FAILS: "1" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("::error::Could not read dist-tags.latest");
  });

  test("an empty npm answer aborts", () => {
    setVersion("0.429.1");
    const result = runGuard("release/0.429", {});
    expect(result.code).toBe(1);
    expect(result.output).toContain("::error::Could not read dist-tags.latest");
  });
});
