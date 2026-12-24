// Files the framework manages in an app: `kumiko check managed`, `kumiko sync-managed` and what
// the templates render. The checks of package.json and runners are in managed-files-checks.test.ts.

import { describe, expect, test } from "bun:test";
import { existsSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CURRENT_INFRA_REF,
  checkManagedFiles,
  INFRA_BUILD_PIN,
  isManagedDrift,
  type ManagedFileReport,
  readManagedMarker,
  renderManagedTemplates,
  resolveManagedAppFacts,
  syncManagedFiles,
} from "../managed-files/index.ts";
import { render } from "../scaffold-deploy.ts";
import { devServers, textOf } from "./dev-server-stage.ts";

const { folder } = devServers();

const CI = ".github/workflows/ci.yml";
const RELEASE = ".github/workflows/release.yml";
const CACHE_CLEANUP = ".github/workflows/cache-cleanup.yml";

const APP_CONFIG = `import { defineAppConfig } from "@cosmicdrift/kumiko-framework/config";
export default defineAppConfig({
  features: [],
  client: { entries: ["src/client.tsx"] },
  ports: { dev: 4400, e2e: 4401, infra: { meilisearch: 17710 } },
});
`;

type DeployOptions = Readonly<Record<string, unknown>>;

const packageJson = (deploy?: DeployOptions) => ({
  name: "shop-app",
  kumiko: deploy && { deploy },
});

/**
 * An app that has no managed file yet. `deploy` is package.json#kumiko.deploy, `at` puts the app
 * into a subfolder, `files` are paths from the outer folder.
 */
function newApp({
  deploy,
  at = "",
  files = {},
}: {
  deploy?: DeployOptions;
  at?: string;
  files?: Record<string, string | object>;
} = {}) {
  const outerFolder = folder({
    [join(at, "package.json")]: packageJson(deploy),
    [join(at, "kumiko.config.ts")]: APP_CONFIG,
    ...files,
  });
  const appRoot = join(outerFolder, at);
  const facts = () => resolveManagedAppFacts({ appRoot, uiRoots: ["src/features/*/web"] });
  const write = (path: string, content: string) => writeFileSync(join(appRoot, path), content);
  return {
    appRoot,
    facts,
    write,
    read: textOf(appRoot),
    has: (path: string) => existsSync(join(appRoot, path)),
    setDeploy: (changed: DeployOptions) =>
      write("package.json", JSON.stringify(packageJson(changed))),
    sync: ({ write: writes = true, adopt = false } = {}) =>
      syncManagedFiles(facts(), { write: writes, adopt }),
    check: () => checkManagedFiles(facts()),
    report(path: string): ManagedFileReport {
      const found = checkManagedFiles(facts()).files.find((file) => file.path === path);
      if (found === undefined) throw new Error(`no report for ${path}`);
      return found;
    },
  };
}

/** The same app after `kumiko sync-managed`. */
function syncedApp(options: Parameters<typeof newApp>[0] = {}) {
  const app = newApp(options);
  app.sync();
  return app;
}

const ciOf = (deploy?: DeployOptions) => syncedApp({ deploy }).read(CI);

describe("managed marker", () => {
  const MARKERS: [string, string, ReturnType<typeof readManagedMarker>][] = [
    ["the marker line", "# kumiko-managed\nx\n", { kind: "managed" }],
    ["a marker below a shebang", "#!/bin/sh\n# kumiko-managed\nx\n", { kind: "managed" }],
    [
      "a local marker with its reason",
      "// kumiko-managed\n// kumiko-managed: local needs minio\n",
      { kind: "local", reason: "needs minio" },
    ],
    ["a file without a marker", "name: ci\n", { kind: "unmarked" }],
  ];
  test.each(MARKERS)("reads %s", (_case, content, marker) => {
    expect(readManagedMarker(content)).toEqual(marker);
  });

  test("a local marker without a reason is invalid", () => {
    expect(readManagedMarker("# kumiko-managed\n# kumiko-managed: local \n").kind).toBe("invalid");
  });
});

describe("kumiko check managed", () => {
  test("freshly synced files match the template", () => {
    const app = syncedApp();
    const { adopted, files } = app.check();
    expect(adopted).toBe(true);
    // Seeds are app-owned and only checked for existence.
    const drift = files.filter(isManagedDrift).map((file) => file.path);
    expect(drift.sort()).toEqual(["bin/env-schema.ts", "bin/server.ts"]);
    expect(app.report(CI).state).toBe("ok");
    expect(app.report("bunfig.dom.toml").state).toBe("ok");
  });

  test("one changed line is drift with a diff naming both sides", () => {
    const app = syncedApp();
    const original = app.read(CACHE_CLEANUP);
    app.write(CACHE_CLEANUP, original.replace(/^.*runs-on:.*$/m, "    runs-on: mac"));

    const drifted = app.report(CACHE_CLEANUP);
    expect(drifted.state).toBe("differs");
    const diff = drifted.state === "differs" ? drifted.diff : "";
    expect(diff).toContain("+     runs-on: mac");
    expect(diff).toContain("-     runs-on: ubuntu-latest");
  });

  test("a local marker skips the file and lists the reason", () => {
    const app = syncedApp();
    const localMarker = "# kumiko-managed: local deploys via argo\nchanged: true\n";
    app.write(
      RELEASE,
      app.read(RELEASE).replace("# kumiko-managed\n", `# kumiko-managed\n${localMarker}`),
    );

    const local = app.report(RELEASE);
    expect(isManagedDrift(local)).toBe(false);
    expect(local).toMatchObject({ state: "local", reason: "deploys via argo" });
  });

  test("structural files must extend the framework presets", () => {
    const app = syncedApp();
    app.write("biome.json", JSON.stringify({ formatter: { enabled: true } }));
    expect(isManagedDrift(app.report("biome.json"))).toBe(true);
    app.write(
      "tsconfig.json",
      `{
  // app override
  "extends": "@cosmicdrift/kumiko-framework/tsconfig.app.json",
  "include": ["src"],
}
`,
    );
    expect(app.report("tsconfig.json").state).toBe("ok");
  });

  test("reports pin errors from the app's package.json", () => {
    const app = newApp({
      files: {
        "package.json": {
          name: "shop-app",
          kumiko: { deploy: { infraRef: "reusables-v1.0.0" } },
          dependencies: { "@cosmicdrift/kumiko-framework": "^0.379.0" },
        },
      },
    });
    expect(app.check().errors).toHaveLength(1);
  });
});

describe("kumiko sync-managed", () => {
  test("never overwrites an unmarked file without --adopt", () => {
    const app = newApp({ files: { [CI]: "name: hand-written\n" } });

    expect(app.sync().find((action) => action.path === CI)?.action).toBe("skip");
    expect(app.read(CI)).toBe("name: hand-written\n");

    app.sync({ adopt: true });
    expect(readManagedMarker(app.read(CI))).toEqual({ kind: "managed" });
  });

  test("keeps local files and app-owned files untouched", () => {
    const app = syncedApp();
    const local = "# kumiko-managed\n# kumiko-managed: local custom rollout\nname: own\n";
    app.write(RELEASE, local);
    app.write("biome.json", '{ "extends": ["x"] }\n');

    app.sync({ adopt: true });
    expect(app.read(RELEASE)).toBe(local);
    expect(app.read("biome.json")).toBe('{ "extends": ["x"] }\n');
    expect(app.read("kumiko.config.ts")).toBe(APP_CONFIG);
  });

  test("refuses to write through a symlinked directory", () => {
    const app = newApp();
    const outside = folder();
    symlinkSync(outside, join(app.appRoot, "deploy"));

    const actions = app.sync({ adopt: true });
    expect(actions.find((action) => action.path === "deploy/Dockerfile")).toMatchObject({
      action: "skip",
      skippedBecause: "deploy is a symlink",
    });
    expect(existsSync(join(outside, "Dockerfile"))).toBe(false);
  });

  test("dry run writes nothing", () => {
    const app = newApp();
    const actions = app.sync({ write: false });
    expect(actions.some((action) => action.action === "create")).toBe(true);
    expect(app.has(".github")).toBe(false);
  });

  test("an app in a monorepo subfolder gets no .github or .husky of its own", () => {
    const app = syncedApp({ at: "apps/game-server", files: { ".git/HEAD": "" } });
    expect(app.has("deploy")).toBe(true);
    expect(app.has(".github")).toBe(false);
    expect(app.has(".husky")).toBe(false);
    const checked = app.check().files.map((file) => file.path);
    expect(checked.filter((path) => /^\.(github|husky)\//.test(path))).toEqual([]);
  });

  test.each([
    ["directory", "solon/.git/HEAD", ""],
    ["file", "solon/.git", "gitdir: ../.git/worktrees/solon\n"],
  ])("below another repo an app keeps its workflows, .git is a %s", (_kind, gitPath, content) => {
    const app = syncedApp({ at: "solon", files: { ".git/HEAD": "", [gitPath]: content } });
    expect(app.facts().atGitRoot).toBe(true);
    expect(app.has(CI)).toBe(true);
    expect(app.has(".husky/pre-push")).toBe(true);
    const checked = app.check().files.map((file) => file.path);
    expect(checked).toContain(CI);
    expect(checked).toContain(".husky/pre-push");
  });
});

describe("rejected values", () => {
  test("an app name that could inject into workflows or shell", () => {
    const { appRoot } = newApp();
    expect(() => resolveManagedAppFacts({ appRoot, appName: "shop$(id)", uiRoots: [] })).toThrow(
      /kebab-case/,
    );
  });

  test.each([
    ["a release namespace that is no Kubernetes name", { namespace: "prod\nrun: evil" }],
    ["an infraRef that could inject into a workflow", { infraRef: "main\nrun: evil" }],
    ["an e2eShards below 1", { e2eShards: 0 }],
  ])("%s", (_case, deploy) => {
    const app = newApp({ deploy });
    expect(() => app.sync({ write: false })).toThrow();
  });
});

describe("templates outside the workflows", () => {
  test("bin/kumiko.ts is a managed template running the standalone CLI", () => {
    const templates = renderManagedTemplates(newApp().facts());
    const content = templates.find((file) => file.path === "bin/kumiko.ts")?.content ?? "";
    expect(content).toContain("runStandaloneCli");
    expect(content).toContain("kmsMode: appConfig.kmsMode");
    expect(readManagedMarker(content).kind).toBe("managed");
  });

  test("the husky template is the framework's own pre-push hook, without a bypass variable", () => {
    const packages = textOf(join(import.meta.dir, "../../.."));
    const template = packages("dev-server/templates/managed/husky-pre-push.template");
    expect(template).toBe(packages("guards/hooks/pre-push"));
    expect(template).not.toContain("PRE_PUSH_SKIP");
  });

  test("render leaves GitHub expressions alone", () => {
    // Joined so the literal does not read as a JS template placeholder.
    const githubExpression = ["$", "{{ github.sha }}"].join("");
    expect(render(`${githubExpression} {{appName}}`, { appName: "shop-app" }, {})).toBe(
      `${githubExpression} shop-app`,
    );
  });
});

describe("infra pins and visibility", () => {
  test("infraRef pins every private reusable workflow to the tag", () => {
    const app = syncedApp({ deploy: { infraRef: "infra-v3" } });
    expect(app.read(CI)).toContain("@infra-v3");
    expect(app.read(CI)).not.toContain("@main");
    expect(app.read(RELEASE)).toContain("_app-deploy.yml@infra-v3");
    expect(app.check().errors).toEqual([]);
  });

  test("without infraRef the workflows pin the framework's infra tag and the check passes", () => {
    const app = syncedApp();
    const ci = app.read(CI);
    expect(ci).toContain(`_app-test.yml@${CURRENT_INFRA_REF}`);
    expect(ci).toContain(
      `_docker-build-push.yml@${INFRA_BUILD_PIN.sha} # ${INFRA_BUILD_PIN.tag}\n`,
    );
    expect(ci).not.toContain("@main");
    expect(app.read(RELEASE)).toContain(`_app-deploy.yml@${CURRENT_INFRA_REF}`);
    expect(app.check().errors).toEqual([]);
  });

  test("public visibility has no private reusables and only a rollout hint", () => {
    const app = syncedApp({ deploy: { visibility: "public" } });
    expect(app.read(CI)).not.toContain("_app-deploy.yml");
    expect(app.read(CI)).not.toContain("infra/.github");
    expect(app.read(RELEASE)).not.toContain("_app-deploy.yml");
    expect(app.read(RELEASE)).toContain(
      "gh workflow run public-app-rollout.yml --repo cosmicdriftgamestudio/infra -f app=shop-app",
    );
    expect(app.check().errors).toEqual([]);
  });

  test("public ci.yml has the Meilisearch port, the install cache and both lints", () => {
    const ci = ciOf({ visibility: "public" });
    expect(ci).toContain("MEILI_URL: http://localhost:17700");
    expect(ci).toContain("MEILI_MASTER_KEY: kumiko-dev-key");
    expect(ci).toContain("path: ~/.bun/install/cache");
    expect(ci).toContain("run: bun kumiko-guards comment-lang");
    expect(ci).toContain("run: bun kumiko agent lint");
  });
});

describe("ci.yml", () => {
  test("switches service inputs from the infra ports", () => {
    const ci = ciOf();
    expect(ci).toContain("meilisearch: true");
    expect(ci).not.toContain("minio: true");
    expect(ci).toContain("${{ ");
  });

  test("the test job grants the read permissions the v2 reusable test workflow asks for", () => {
    expect(ciOf()).toMatch(
      /\n {2}test:\n {4}needs: changes\n {4}if: \$\{\{ !cancelled\(\) && contains\(fromJSON\('\["pull_request","merge_group"\]'\), github\.event_name\) \}\}\n {4}permissions:\n {6}contents: read\n {6}packages: read\n {6}pull-requests: read\n {4}uses: /,
    );
  });

  test("checks run on pull requests only and the build does not wait for them", () => {
    const ci = ciOf();
    expect(ci).toMatch(
      /\n {2}integration:\n {4}needs: changes\n {4}if: \$\{\{ !cancelled\(\) && contains\(fromJSON\('\["pull_request","merge_group"\]'\), github\.event_name\) \}\}\n/,
    );
    expect(ci).not.toMatch(/^\s+needs: (?!changes$)/m);
  });

  test("the docs-only changes job comes from the pinned infra repo", () => {
    const ci = ciOf();
    expect(ci).toContain("  changes:\n");
    expect(ci).toContain(`infra/.github/actions/docs-only@${CURRENT_INFRA_REF}`);
  });

  test.each(["test", "integration", "e2e"])("%s is gated on the docs-only changes job", (job) => {
    const block = ciOf().split(`\n  ${job}:\n`)[1]?.split("\n\n")[0] ?? "";
    expect(block).toContain("needs: changes");
    expect(block).toContain("!cancelled()");
    expect(block).toContain("docs-only: ${{ needs.changes.outputs.docs-only == 'true' }}");
  });

  test.each(["doc-status-guard", "shards:", "chromium-full", "gha-cache"])(
    "renders no %s input by default",
    (input) => {
      expect(ciOf()).not.toContain(input);
    },
  );

  test("docStatusGuard, e2eShards and e2eChromiumFull render their inputs", () => {
    expect(ciOf({ docStatusGuard: false })).toContain("doc-status-guard: false");
    const e2e = ciOf({ e2eShards: 4, e2eChromiumFull: true });
    expect(e2e).toContain("      shards: 4\n");
    expect(e2e).toContain("      chromium-full: true\n");
  });

  test("e2eShards 1 renders no shards input", () => {
    expect(ciOf({ e2eShards: 1 })).not.toContain("shards:");
  });

  test("buildLayerCache renders gha-cache in the build job only", () => {
    const app = syncedApp({ deploy: { buildLayerCache: true } });
    const ci = app.read(CI);
    expect(ci.match(/gha-cache/g)).toHaveLength(1);
    expect(ci.split("\n  build:\n")[1]).toContain("      gha-cache: true\n");
    expect(app.check().errors).toEqual([]);
  });
});

describe("app-* jobs in ci.yml", () => {
  const APP_JOB =
    "  app-seed-check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo own\n";
  const withAppJob = (ci: string) => `${ci.replace(/\n+$/, "")}\n\n${APP_JOB}`;

  test("are no drift and survive a sync", () => {
    const app = syncedApp();
    app.write(CI, withAppJob(app.read(CI)));

    expect(app.report(CI).state).toBe("ok");
    app.sync();
    expect(app.read(CI)).toContain("app-seed-check:");
  });

  test("survive a sync after a template change", () => {
    const app = syncedApp();
    app.write(CI, withAppJob(app.read(CI)));
    app.setDeploy({ infraRef: "infra-v4" });

    expect(app.report(CI).state).toBe("differs");
    app.sync();
    expect(app.read(CI)).toContain("@infra-v4");
    expect(app.read(CI)).toContain("app-seed-check:");
    expect(app.report(CI).state).toBe("ok");
  });

  test("do not hide drift in a managed job next to them", () => {
    const app = syncedApp();
    app.write(CI, withAppJob(app.read(CI).replace("name: CI", "name: Own CI")));
    expect(app.report(CI).state).toBe("differs");
  });
});
