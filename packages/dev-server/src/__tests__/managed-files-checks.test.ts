// The single checks behind `kumiko check managed`: package.json scripts, Kumiko version pins,
// listDefaults in the runners, and the app-* jobs an app may add to a managed workflow.

import { describe, expect, test } from "bun:test";
import { appJobsOf, stripAppJobs, withAppJobsOf } from "../managed-files/app-jobs.ts";
import {
  checkAppScripts,
  findKumikoPinErrors,
  PREPARE_SCRIPT,
  STANDARD_APP_SCRIPTS,
} from "../managed-files/index.ts";
import { findListDefaultsWiringErrors } from "../managed-files/list-defaults-wiring.ts";
import { devServers } from "./dev-server-stage.ts";

const { folder } = devServers();

describe("script standard", () => {
  test("lists missing standard scripts and classifies extras", () => {
    const scripts = Object.fromEntries(
      STANDARD_APP_SCRIPTS.filter((name) => name !== "screenshots").map((name) => [name, "x"]),
    );
    const report = checkAppScripts(
      { ...scripts, prepare: PREPARE_SCRIPT, shots: "x", "eval:triage": "x" },
      { hasUi: true },
    );
    expect(report.missing).toEqual(["screenshots"]);
    expect(report.knownExtras).toEqual(["shots"]);
    expect(report.appExtras).toEqual(["eval:triage"]);
  });

  test("prepare is required at the git root and not in a monorepo subfolder", () => {
    const missingAt = (atGitRoot?: boolean) =>
      checkAppScripts({}, { hasUi: false, atGitRoot }).missing;
    expect(missingAt(true)).toContain("prepare");
    expect(missingAt()).toContain("prepare");
    expect(missingAt(false)).not.toContain("prepare");
  });

  test("test:dom is only required with uiRoots", () => {
    expect(checkAppScripts({}, { hasUi: false }).missing).not.toContain("test:dom");
    expect(checkAppScripts({}, { hasUi: true }).missing).toContain("test:dom");
  });
});

describe("timeouts in test commands", () => {
  const GOOD = {
    test: "bun test --dots",
    "test:dom": "bun test --dots --config=bunfig.dom.toml .test.tsx",
    "test:real": "bun --config=bunfig.real.toml test --timeout=240000 real.test.ts",
    "test:integration": "bun kumiko-testing integration",
    "test:e2e": "bunx --bun playwright test",
    check: "bun run test && bun run lint",
  };
  const errorsWith = (script: string, command: string): readonly string[] =>
    checkAppScripts({ ...GOOD, [script]: command }, { hasUi: true }).testCommandErrors;

  test("accepts commands that match their class", () => {
    expect(checkAppScripts(GOOD, { hasUi: true }).testCommandErrors).toEqual([]);
  });

  test("skips configs it does not know", () => {
    const command = "bun test src --config=bunfig.coverage.toml";
    expect(errorsWith("test:lib-coverage", command)).toEqual([]);
  });

  test.each([
    [
      "a dom script with a raised timeout",
      "test:dom",
      "bun test --dots --config=bunfig.dom.toml --timeout=15000 .test.tsx",
      "--timeout=5000 (TEST_TIMEOUT_MS.dom)",
    ],
    [
      "a real script without --timeout",
      "test:real",
      "bun --config=bunfig.real.toml test",
      "TEST_TIMEOUT_MS.real",
    ],
  ])("flags %s", (_case, script, command, message) => {
    expect(errorsWith(script, command)).toEqual([expect.stringContaining(message)]);
  });

  test("flags integration tests that bypass kumiko-testing", () => {
    const command = "bun test --config=bunfig.integration.toml";
    expect(errorsWith("test:integration", command)).toContainEqual(
      expect.stringContaining("must delegate to"),
    );
  });
});

describe("Kumiko dependency pins", () => {
  const ONE_VERSION_PER_SCOPE = {
    name: "shop-app",
    dependencies: {
      "@cosmicdrift/kumiko-framework": "0.379.0",
      "@cosmicdrift/kumiko-renderer": "0.379.0",
      "@cosmicdriftgamestudio/kumiko-enterprise": "0.61.0",
      react: "^19.0.0",
    },
    devDependencies: { "create-kumiko-app": "0.379.0", "@cosmicdrift/kumiko-testing": "0.379.0" },
  };

  test.each([
    ["exact versions, one per scope", ONE_VERSION_PER_SCOPE],
    ["workspace: specs", { dependencies: { "@cosmicdrift/kumiko-framework": "workspace:*" } }],
    [
      "a lower bound in peerDependencies",
      { peerDependencies: { "@cosmicdrift/kumiko-framework": ">=0.379.0" } },
    ],
    [
      "overrides of other packages",
      { overrides: { undici: "7.0.0" }, resolutions: { "html-to-text": "10.0.1" } },
    ],
  ])("allows %s", (_case, packageJson) => {
    expect(findKumikoPinErrors(packageJson)).toEqual([]);
  });

  test.each([
    [
      "a caret range",
      { dependencies: { "@cosmicdrift/kumiko-framework": "^0.379.0" } },
      "@cosmicdrift/kumiko-framework@^0.379.0",
    ],
    [
      "two versions inside one scope",
      {
        dependencies: { "@cosmicdrift/kumiko-framework": "0.379.0" },
        devDependencies: { "@cosmicdrift/kumiko-testing": "0.378.0" },
      },
      "@cosmicdrift packages are pinned to 2 versions (0.378.0, 0.379.0)",
    ],
    [
      "an override of a Kumiko package",
      { overrides: { "@cosmicdrift/kumiko-framework": "0.420.0" } },
      "#overrides",
    ],
    [
      "a resolution of a gamestudio Kumiko package",
      { resolutions: { "@cosmicdriftgamestudio/kumiko-x": "1.0.0" } },
      "#resolutions",
    ],
  ])("reports %s as one error", (_case, packageJson, message) => {
    const errors = findKumikoPinErrors(packageJson);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(message);
  });

  test("tilde, dist-tag and git specs are errors too", () => {
    const dependencies = {
      "@cosmicdrift/kumiko-types": "~0.379.0",
      "@cosmicdrift/kumiko-cli": "latest",
      "@cosmicdriftgamestudio/kumiko-enterprise": "github:org/repo",
    };
    expect(findKumikoPinErrors({ dependencies })).toHaveLength(3);
  });
});

describe("listDefaults wiring", () => {
  const configWith = (extra: string) =>
    `export default defineAppConfig({ features: [], client: { entries: [] }, ports: { dev: 1, e2e: 2 }, ${extra} });`;

  test("a runner without listDefaults fails when the config sets it", () => {
    const appRoot = folder({
      "kumiko.config.ts": configWith("listDefaults: { table: { columnPicker: true } },"),
      "bin/main.ts": "await runProdApp({ features: APP_FEATURES });",
      "bin/worker.ts": "await runWorkerApp({ features: APP_FEATURES, listDefaults });",
    });
    const errors = findListDefaultsWiringErrors(appRoot);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("bin/main.ts: runProdApp()");
  });

  test("runners passing listDefaults, or spreading options, are accepted", () => {
    const appRoot = folder({
      "kumiko.config.ts": configWith("listDefaults: LIST_DEFAULTS,"),
      "bin/main.ts": "await runProdApp({ features, listDefaults: appConfig.listDefaults });",
      "bin/dev.ts": "await runDevApp({ ...SHARED_OPTIONS });",
    });
    expect(findListDefaultsWiringErrors(appRoot)).toEqual([]);
  });

  test("nothing is required while the config sets no listDefaults", () => {
    const appRoot = folder({
      "kumiko.config.ts": configWith(""),
      "bin/main.ts": "await runProdApp({ features: APP_FEATURES });",
    });
    expect(findListDefaultsWiringErrors(appRoot)).toEqual([]);
  });
});

describe("app-owned workflow jobs", () => {
  const OWN_JOB = `  # Own seed check
  app-seed:
    runs-on: ubuntu-latest
    steps:
      - run: echo seed

`;
  const workflowWith = (ownJob: string) => `name: CI
on: push

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: bun test

${ownJob}  build:
    runs-on: ubuntu-latest
    steps:
      - run: bun build
`;
  const WORKFLOW = workflowWith(OWN_JOB);
  const PLAIN_WORKFLOW = workflowWith("");

  test("stripAppJobs removes only app-* jobs and their intro comment", () => {
    const stripped = stripAppJobs(WORKFLOW);
    expect(stripped).not.toContain("app-seed");
    expect(stripped).not.toContain("Own seed check");
    expect(stripped).toContain("  test:");
    expect(stripped).toContain("  build:");
  });

  test("a workflow without app jobs is returned unchanged", () => {
    expect(stripAppJobs(PLAIN_WORKFLOW)).toBe(PLAIN_WORKFLOW);
    expect(appJobsOf(PLAIN_WORKFLOW)).toBe("");
  });

  test("appJobsOf returns the job blocks including the intro comment", () => {
    const jobs = appJobsOf(WORKFLOW);
    expect(jobs).toContain("# Own seed check");
    expect(jobs).toContain("app-seed:");
    expect(jobs).not.toContain("build:");
  });

  test("withAppJobsOf appends the existing app jobs to a fresh render", () => {
    const rendered = "name: CI\njobs:\n  test:\n    runs-on: x\n";
    const merged = withAppJobsOf(rendered, WORKFLOW);
    expect(merged).toContain("  test:");
    expect(merged.endsWith("echo seed\n")).toBe(true);
    expect(stripAppJobs(merged)).toBe(stripAppJobs(rendered).replace(/\n+$/, "\n"));
  });

  test("withAppJobsOf leaves the render alone without app jobs", () => {
    expect(withAppJobsOf("name: CI\n", "name: CI\njobs:\n  test:\n    runs-on: x\n")).toBe(
      "name: CI\n",
    );
  });

  test("app jobs with a trailing comment or a quoted name are still recognised", () => {
    const testJob = "  test:\n    runs-on: x\n";
    const appJobs = "  app-a: # own check\n    runs-on: x\n  'app-b':\n    runs-on: x\n";
    const buildJob = "  build:\n    runs-on: x\n";
    const content = `jobs:\n${testJob}${appJobs}${buildJob}`;
    expect(stripAppJobs(content)).toBe(`jobs:\n${testJob}${buildJob}`);
    expect(appJobsOf(content)).toContain("app-a: # own check");
    expect(appJobsOf(content)).toContain("'app-b':");
  });

  test("a top-level key after jobs ends the last app job", () => {
    const content = "jobs:\n  app-x:\n    runs-on: x\nenv:\n  A: b\n";
    expect(stripAppJobs(content)).toBe("jobs:\nenv:\n  A: b\n");
  });
});
