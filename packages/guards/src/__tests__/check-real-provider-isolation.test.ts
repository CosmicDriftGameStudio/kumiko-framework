import { describe, expect, test } from "bun:test";
import { check } from "../check-real-provider-isolation";
import type { RepoManifest } from "../repo-manifest/index.ts";
import { fixtureRoot } from "./parent-workspace-fixture";
import { useTempDirs } from "./source-fixtures";

const tempDir = useTempDirs();

const APP: RepoManifest = { kind: "app", sourceRoots: ["src"], testGlobs: ["src/**/*.test.ts"] };
const FRAMEWORK: RepoManifest = {
  kind: "framework",
  sourceRoots: ["packages/*/src"],
  testGlobs: ["packages/*/src/**/*.test.ts"],
};

function runCheck(files: Record<string, string>, manifest = APP) {
  const root = tempDir("real-provider-isolation-guard-", files);
  return check.run([fixtureRoot(`fixture-${manifest.kind}`, root, manifest)]);
}

const CI = ".github/workflows/ci.yml";
const packageJson = (scripts: Record<string, string>) =>
  JSON.stringify({ name: "fixture-app", scripts });
const ignoring = (pattern: string) => `[test]\npathIgnorePatterns = ["${pattern}"]\n`;
const INTEGRATION_ONLY = ignoring("**/*.integration.test.ts");
const REAL_CI = "KUMIKO_REAL_PROVIDERS=1 bun test";

describe("Real-Provider-Isolation Guard (check.run)", () => {
  // Rows: name, files, expected violating file, text the message must contain.
  test.each<[string, Record<string, string>, string, string]>([
    [
      "a CI workflow that sets KUMIKO_REAL_PROVIDERS",
      { [CI]: "env:\n  KUMIKO_REAL_PROVIDERS: 1\njobs: {}\n" },
      CI,
      "",
    ],
    ["a CI workflow invoking test:real", { [CI]: "      - run: bun run test:real\n" }, CI, ""],
    [
      "a package.json script outside test:real/e2e:real that sets the real-provider env",
      {
        "package.json": packageJson({
          ci: REAL_CI,
          "test:real": "KUMIKO_REAL_PROVIDERS=1 bun --config=bunfig.real.toml test real.test.ts",
        }),
      },
      "package.json",
      'script "ci"',
    ],
    [
      "a default script that chains into test:real",
      {
        "package.json": packageJson({
          test: "bun test && bun run test:real",
          "test:real": "bun test real.test.ts",
        }),
      },
      "package.json",
      'script "test"',
    ],
    [
      "a workspace package.json (relative path), skipping node_modules",
      {
        "package.json": JSON.stringify({ name: "fixture-app", workspaces: ["packages/*"] }),
        "packages/api/package.json": packageJson({ ci: REAL_CI }),
        "packages/api/node_modules/dep/package.json": packageJson({ ci: REAL_CI }),
      },
      "packages/api/package.json",
      "",
    ],
    [
      "an app bunfig.toml missing the *.real.test.ts exclusion",
      { "bunfig.toml": INTEGRATION_ONLY },
      "bunfig.toml",
      "",
    ],
    [
      "a *.real.test.ts entry only in a comment or under coveragePathIgnorePatterns",
      {
        "bunfig.toml":
          '[test]\n# pathIgnorePatterns = ["**/*.real.test.ts"]\ncoveragePathIgnorePatterns = ["**/*.real.test.ts"]\npathIgnorePatterns = ["**/*.integration.test.ts"]\n',
      },
      "bunfig.toml",
      "",
    ],
  ])("flags %s", async (_name, files, file, message) => {
    const { violations } = await runCheck(files);
    expect(violations.map((v) => v.file)).toEqual([file]);
    expect(violations[0]?.message).toContain(message);
  });

  test.each<[string, Record<string, string>, RepoManifest]>([
    [
      "a clean CI workflow",
      {
        [CI]: "jobs:\n  test:\n    steps:\n      - run: bun test\n",
        "package.json": packageJson({ test: "bun test" }),
      },
      APP,
    ],
    [
      "the multi-line pathIgnorePatterns array the bunfig template generates",
      {
        "bunfig.toml":
          '[test]\npathIgnorePatterns = [\n  "**/*.integration.test.ts",\n  "**/*.real.test.ts",\n]\n',
      },
      APP,
    ],
    [
      "bunfig.real.toml lacking the exclusion (it targets .real. files)",
      { "bunfig.real.toml": INTEGRATION_ONLY },
      APP,
    ],
    [
      "a repo-specific bunfig outside the template's set (e.g. a coverage-ratchet config)",
      { "bunfig.coverage.toml": '[test]\ncoveragePathIgnorePatterns = ["**/node_modules/**"]\n' },
      APP,
    ],
    [
      "a framework repo's own bunfig.toml (it doesn't consume its own scaffold)",
      { "bunfig.toml": INTEGRATION_ONLY },
      FRAMEWORK,
    ],
  ])("does not flag %s", async (_name, files, manifest) => {
    expect((await runCheck(files, manifest)).violations).toEqual([]);
  });

  test("is not applicable when no roots are resolved", async () => {
    const outcome = await check.run([]);
    expect(outcome.notApplicable).toBe(true);
    expect(outcome.violations).toEqual([]);
  });
});

describe("Real-Provider-Isolation Guard: workflow triggers", () => {
  const realRunSteps = "jobs:\n  real:\n    steps:\n      - run: bun run e2e:real\n";
  const violationsFor = async (trigger: string) =>
    (await runCheck({ ".github/workflows/real.yml": `${trigger}${realRunSteps}` })).violations
      .length;
  const CRON = 'on:\n  schedule:\n    - cron: "0 3 * * 1"\n';

  test.each<[string, string, number]>([
    ["allows e2e:real in a schedule-only workflow", CRON, 0],
    ["allows e2e:real with workflow_dispatch only (string form)", "on: workflow_dispatch\n", 0],
    [
      "allows schedule plus workflow_dispatch (list form)",
      "on: [schedule, workflow_dispatch]\n",
      0,
    ],
    ["flags schedule mixed with push", `${CRON}  push:\n    branches: [main]\n`, 1],
    ["flags a pull_request workflow", "on: pull_request\n", 1],
    ["flags pull_request_target", "on: [workflow_dispatch, pull_request_target]\n", 1],
    ["flags a reusable workflow_call workflow", "on:\n  workflow_call: {}\n", 1],
    ["flags a workflow without a trigger", "", 1],
  ])("%s", async (_name, trigger, count) => {
    expect(await violationsFor(trigger)).toBe(count);
  });

  test("flags e2e:real when the trigger cannot be parsed", async () => {
    expect(await violationsFor("on: [schedule\n")).toBeGreaterThan(0);
  });
});
