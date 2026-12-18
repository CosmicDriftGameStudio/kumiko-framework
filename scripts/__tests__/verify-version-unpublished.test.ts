import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = fileURLToPath(new URL("..", import.meta.url));

const NPM_STUB = `#!/usr/bin/env bash
if [ "$1" = "view" ]; then
  if [ -n "\${STUB_LOOKUP_FAILS:-}" ]; then
    echo "npm error code E503" >&2
    echo "npm error 503 Service Unavailable" >&2
    exit 1
  fi
  if [ "\${STUB_PUBLISHED:-}" = "$2" ]; then echo "\${2##*@}"; exit 0; fi
  if [ -n "\${STUB_EMPTY_OK:-}" ]; then exit 0; fi
  echo "npm error code E404" >&2
  echo "npm error 404 No match found for version" >&2
  exit 1
fi
exit 1
`;

let stubDir = "";
let repoDir = "";

function runCheck(env: Record<string, string>) {
  const result = Bun.spawnSync(["bash", "scripts/verify-version-unpublished.sh"], {
    cwd: repoDir,
    env: { PATH: `${stubDir}:${process.env["PATH"] ?? ""}`, HOME: process.env["HOME"] ?? "", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: result.exitCode, output: `${result.stdout.toString()}${result.stderr.toString()}` };
}

beforeAll(() => {
  stubDir = mkdtempSync(join(tmpdir(), "verify-unpublished-stubs-"));
  writeFileSync(join(stubDir, "npm"), NPM_STUB, { mode: 0o755 });
  repoDir = mkdtempSync(join(tmpdir(), "verify-unpublished-repo-"));
  mkdirSync(join(repoDir, "scripts"));
  mkdirSync(join(repoDir, "packages/framework"), { recursive: true });
  writeFileSync(join(repoDir, "packages/framework/package.json"), JSON.stringify({ name: "@cosmicdrift/kumiko-framework", version: "0.431.0" }));
  copyFileSync(join(SCRIPTS_DIR, "verify-version-unpublished.sh"), join(repoDir, "scripts", "verify-version-unpublished.sh"));
});

afterAll(() => {
  rmSync(stubDir, { recursive: true, force: true });
  rmSync(repoDir, { recursive: true, force: true });
});

describe("verify-version-unpublished.sh", () => {
  test("a version npm answers E404 for passes", () => {
    expect(runCheck({}).code).toBe(0);
  });

  test("a version already on npm fails with the version named", () => {
    const result = runCheck({ STUB_PUBLISHED: "@cosmicdrift/kumiko-framework@0.431.0" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("@cosmicdrift/kumiko-framework@0.431.0 is already published");
  });

  test("any other lookup failure fails closed", () => {
    const result = runCheck({ STUB_LOOKUP_FAILS: "1" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("lookup");
  });

  test("a successful but empty answer fails closed", () => {
    const result = runCheck({ STUB_EMPTY_OK: "1" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("empty answer");
  });
});
