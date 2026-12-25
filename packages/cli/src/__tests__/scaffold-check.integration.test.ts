// A fresh `kumiko new app` must pass its own `kumiko check`, managed files and
// script standard included, and typecheck against the framework presets.
// The fixture sits inside the repo so @cosmicdrift/* resolves through the
// workspace node_modules, but outside any __tests__ directory: the guards treat
// such paths as test sources and would scan a different file set than an app
// has. `git init` makes it its own repo root for the CLI.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  SCAFFOLD_STARTERS,
  type ScaffoldStarter,
  scaffoldApp,
} from "@cosmicdrift/kumiko-dev-server";
import { renderTestSetup } from "@cosmicdrift/kumiko-testing/scaffold";
import type { CheckStepId } from "../commands/check";

const FIXTURE_ROOT = join(import.meta.dir, "..", "..", "..", "..", ".tmp-fixtures");
const CLI_BIN = join(import.meta.dir, "..", "..", "bin", "cli.ts");
const createdDirs: string[] = [];
const runningProcs = new Set<Bun.Subprocess>();
const appDirs: Partial<Record<ScaffoldStarter, string>> = {};

// One subprocess per test keeps each under the per-test budget; a test that
// still times out must not leave its child running into the next one.
afterEach(() => {
  for (const proc of runningProcs) proc.kill();
  runningProcs.clear();
});

afterAll(() => {
  for (const dir of createdDirs) rmSync(dir, { recursive: true, force: true });
});

// The boot step checks the live row-level security state whenever DATABASE_URL is set, and the
// test preload points it at the shared dev database; a fresh scaffold has no database of its own.
// Empty instead of absent: Bun would fill an absent one from the scaffold's own .env.
function envWithoutDatabase(): Record<string, string | undefined> {
  return { ...process.env, DATABASE_URL: "" };
}

// The blank starter must boot without a demo password, whatever the machine env carries.
function envWithoutDemoAdmin(): Record<string, string | undefined> {
  const {
    DEMO_ADMIN_PASSWORD: _password,
    DEMO_ADMIN_EMAIL: _email,
    ...rest
  } = envWithoutDatabase();
  return rest;
}

async function run(
  cmd: readonly string[],
  cwd: string,
  env: Record<string, string | undefined> = process.env,
): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn({ cmd: [...cmd], cwd, env, stdout: "pipe", stderr: "pipe" });
  runningProcs.add(proc);
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  runningProcs.delete(proc);
  return { code, output: `${stdout}${stderr}` };
}

beforeAll(async () => {
  mkdirSync(FIXTURE_ROOT, { recursive: true });
  const cwd = mkdtempSync(join(FIXTURE_ROOT, "check-"));
  createdDirs.push(cwd);
  for (const starter of SCAFFOLD_STARTERS) {
    const { destination } = await scaffoldApp({
      name: `check-fixture-${starter}`,
      cwd,
      starter,
      testSetup: renderTestSetup,
    });
    const init = await run(["git", "init", "-q"], destination);
    if (init.code !== 0) throw new Error(`git init failed: ${init.output}`);
    appDirs[starter] = destination;
  }
});

function runEnvOf(starter: ScaffoldStarter): Record<string, string | undefined> {
  return starter === "blank" ? envWithoutDemoAdmin() : envWithoutDatabase();
}

function appDirOf(starter: ScaffoldStarter): string {
  const dir = appDirs[starter];
  if (dir === undefined) throw new Error(`no ${starter} fixture`);
  return dir;
}

const STEP_EXPECTATIONS: readonly (readonly [CheckStepId, string | undefined])[] = [
  ["boot", undefined],
  ["guards", undefined],
  ["ui", undefined],
  ["checks", undefined],
  ["lint", undefined],
  ["agent", undefined],
  ["managed", "managed file(s) match the installed template"],
  ["scripts", "all standard scripts present"],
];

describe.each(SCAFFOLD_STARTERS)("scaffolded %s app passes kumiko check", (starter) => {
  test.each(STEP_EXPECTATIONS)("kumiko check %s is green", async (step, expectedLine) => {
    const check = await run(["bun", CLI_BIN, "check", step], appDirOf(starter), runEnvOf(starter));
    expect(check.code, check.output).toBe(0);
    if (expectedLine !== undefined) expect(check.output).toContain(expectedLine);
  });

  test("bun check against the framework presets is green", async () => {
    const tsc = await run(
      ["bun", "check", "--no-script", "-p", "."],
      appDirOf(starter),
      runEnvOf(starter),
    );
    expect(tsc.code, tsc.output).toBe(0);
  });

  test("bun run build produces dist/index.html with a hashed client script", async () => {
    const build = await run(["bun", "run", "build"], appDirOf(starter), runEnvOf(starter));
    expect(build.code, build.output).toBe(0);
    const html = readFileSync(join(appDirOf(starter), "dist", "index.html"), "utf8");
    expect(html).not.toContain('src="/client.js"');
    expect(html).toMatch(/<script[^>]+src="\/assets\/[^"]*client-[A-Za-z0-9]+\.js"/);
  });
});
