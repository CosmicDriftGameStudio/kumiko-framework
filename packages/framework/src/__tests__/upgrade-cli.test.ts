import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
  findFeaturesDirs,
  findPackageChangelogFiles,
  resolveCodemodScript,
  runUpgradeCli,
} from "../upgrade-cli.ts";
import type { UpgradeCliOut } from "../upgrade-cli-internals.ts";
import { findCodemodScriptsRoot, findFeatureChangelogFiles } from "../upgrade-cli-internals.ts";

import { manualEntryId } from "../upgrade-marker-parse.ts";

type MarkerFile = {
  readonly version: string;
  readonly appliedAt: string;
  readonly codemods: readonly unknown[];
  readonly pendingManual?: readonly { id: string; version: string; title: string }[];
  readonly resolvedManual?: readonly {
    id: string;
    resolution: string;
    reason: string;
    resolvedAt: string;
  }[];
};
type JsonReport = {
  currentVersion: unknown;
  installedVersion: unknown;
  pending: Array<{ title: string; manualId?: string }>;
  pendingManual: readonly unknown[];
};
type CliOptions = Parameters<typeof runUpgradeCli>[3];
type ManualRef = { version: string; title: string };

const STATE = ".kumiko/upgrade-state.json";
const CORE = "packages/framework/src/changes.json";
const INSTALLED_PKG = "packages/bundled-features/package.json";
const APPLIED_AT = "2024-01-01T00:00:00Z";
const HOISTED = "node_modules/@cosmicdrift";

const installed = (version: string) => JSON.stringify({ version });
const stored = (version: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ version, appliedAt: APPLIED_AT, codemods: [], ...extra });
const withId = (entry: ManualRef) => ({
  id: manualEntryId(entry.version, entry.title),
  ...entry,
});

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  tempDirs.length = 0;
});

function tmp(files: Record<string, string>): string {
  const cwd = mkdtempSync(join(tmpdir(), "kumiko-upgrade-cli-"));
  tempDirs.push(cwd);
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(cwd, relPath);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf-8");
  }
  return cwd;
}

const read = (cwd: string, relPath: string) => readFileSync(join(cwd, relPath), "utf-8");
const hasMarker = (cwd: string) => existsSync(join(cwd, STATE));
const readMarkerFile = (cwd: string) => JSON.parse(read(cwd, STATE)) as MarkerFile;

async function run(cwd: string, args: readonly string[], options?: CliOptions) {
  const logLines: string[] = [];
  const errLines: string[] = [];
  const out: UpgradeCliOut = {
    log: (line) => logLines.push(line),
    err: (line) => errLines.push(line),
  };
  const exit = await runUpgradeCli(args, cwd, out, options);
  return { exit, logLines, errLines, logs: logLines.join("\n"), errs: errLines.join("\n") };
}

async function report(cwd: string, args: readonly string[]): Promise<JsonReport> {
  const r = await run(cwd, [...args, "--json"]);
  expect(r.exit).toBe(0);
  return JSON.parse(r.logs);
}

async function pendingTitles(cwd: string, from: string): Promise<string[]> {
  return (await report(cwd, ["--from", from])).pending.map((e) => e.title);
}

const CORE_ENTRY = JSON.stringify([
  {
    version: "0.167.0",
    type: "breaking",
    title: "core helper moved",
    migration: "import from /testing",
  },
]);
const FEATURE_ENTRY = JSON.stringify([{ version: "0.166.0", type: "fix", title: "feature fix" }]);
const SERVER_RUNTIME_ENTRY = JSON.stringify([
  { version: "0.168.0", type: "breaking", title: "server-runtime breaking change" },
]);

describe("upgrade command — --help", () => {
  test.each<[string, string]>([
    ["--help", "kumiko-upgrade"],
    ["-h", "--apply"],
  ])("%s prints usage and exits 0 without touching the filesystem", async (flag, usage) => {
    const r = await run("/nonexistent-cwd", [flag]);
    expect(r.exit).toBe(0);
    expect(r.logs).toContain(usage);
    expect(r.errLines).toEqual([]);
  });
});

describe("upgrade command — changelog collection across packages and layouts", () => {
  // Enterprise layouts are detected by the presence of changes.json, not by an "ai-" name prefix.
  test.each<[string, Record<string, string>, string, string[]]>([
    [
      "core changes.json from the framework repo layout",
      { [CORE]: CORE_ENTRY, "packages/bundled-features/src/user/changes.json": FEATURE_ENTRY },
      "",
      ["core helper moved", "feature fix"],
    ],
    [
      "core changes.json in hoisted node_modules, from an app subdir",
      {
        [`${HOISTED}/kumiko-framework/src/changes.json`]: CORE_ENTRY,
        "apps/web/package.json": "{}",
      },
      "apps/web",
      ["core helper moved"],
    ],
    [
      "a hoisted package that is neither framework nor bundled-features",
      {
        [`${HOISTED}/kumiko-server-runtime/src/changes.json`]: SERVER_RUNTIME_ENTRY,
        "apps/web/package.json": "{}",
      },
      "apps/web",
      ["server-runtime breaking change"],
    ],
    [
      "a package without an 'ai-' prefix",
      { "packages/billing-designer/src/changes.json": FEATURE_ENTRY },
      "",
      ["feature fix"],
    ],
    [
      "the flat layout (no src/ subdir)",
      { "packages/billing-designer/changes.json": FEATURE_ENTRY },
      "",
      ["feature fix"],
    ],
  ])("collects %s", async (_name, files, subdir, titles) => {
    expect(await pendingTitles(join(tmp(files), subdir), "0.165.0")).toEqual(titles);
  });

  test("bundled-features is never double-counted next to findFeaturesDirs's collection", async () => {
    const cwd = tmp({
      [`${HOISTED}/kumiko-server-runtime/src/changes.json`]: SERVER_RUNTIME_ENTRY,
      [`${HOISTED}/kumiko-bundled-features/src/user/changes.json`]: FEATURE_ENTRY,
      "apps/web/package.json": "{}",
    });

    const titles = await pendingTitles(join(cwd, "apps/web"), "0.165.0");

    expect(titles.sort()).toEqual(["feature fix", "server-runtime breaking change"].sort());
  });

  test.each<[string, Record<string, string>]>([
    [
      "repo file wins over node_modules",
      { [CORE]: CORE_ENTRY, [`${HOISTED}/kumiko-framework/src/changes.json`]: CORE_ENTRY },
    ],
    [
      "workspace symlink copy of a feature",
      {
        "packages/bundled-features/src/user/changes.json": FEATURE_ENTRY,
        [`${HOISTED}/kumiko-bundled-features/src/user/changes.json`]: FEATURE_ENTRY,
      },
    ],
  ])("%s: no duplicate entries", async (_name, files) => {
    expect(await pendingTitles(tmp(files), "0.165.0")).toHaveLength(1);
  });

  test("core entries older than the current version are filtered out", async () => {
    expect(await pendingTitles(tmp({ [CORE]: CORE_ENTRY }), "0.167.0")).toEqual([]);
  });
});

describe("upgrade command — output and version reporting", () => {
  test("hand-work breaking entries carry the manual id in --json and the text list", async () => {
    const byHand = { type: "breaking", codemod: "scripts/codemod/y.ts" };
    const entries = JSON.stringify([
      { version: "0.167.0", type: "breaking", title: "by hand", migration: "edit it" },
      {
        version: "0.168.0",
        type: "breaking",
        title: "fully codemodded",
        codemod: "scripts/codemod/x.ts",
      },
      { ...byHand, version: "0.169.0", title: "codemod plus hand work", manualAfterCodemod: true },
      { version: "0.170.0", type: "fix", title: "plain fix" },
    ]);
    const cwd = tmp({ [CORE]: entries });

    const json = await report(cwd, ["--from", "0.165.0"]);
    expect(Object.fromEntries(json.pending.map((e) => [e.title, e.manualId]))).toEqual({
      "by hand": manualEntryId("0.167.0", "by hand"),
      "fully codemodded": undefined,
      "codemod plus hand work": manualEntryId("0.169.0", "codemod plus hand work"),
      "plain fix": undefined,
    });

    const text = await run(cwd, ["--from", "0.165.0"]);
    expect(text.exit).toBe(0);
    expect(text.logs).toContain(`0.167.0 · by hand  [${manualEntryId("0.167.0", "by hand")}]`);
    expect(text.logs).toContain("0.168.0 · fully codemodded\n");
    expect(text.logs).not.toContain("fully codemodded  [");
  });

  test("without --apply, pending changes hint that only --apply writes; no marker", async () => {
    const cwd = tmp({ [CORE]: CORE_ENTRY });
    const preview = await run(cwd, ["--from", "0.165.0"]);

    expect(preview.exit).toBe(0);
    expect(preview.logs).toContain("written by --apply (add --dry-run");
    expect(hasMarker(cwd)).toBe(false);
  });

  test("without --apply and nothing pending, no apply hint is printed", async () => {
    const preview = await run(tmp({ [CORE]: CORE_ENTRY }), ["--from", "0.167.0"]);

    expect(preview.exit).toBe(0);
    expect(preview.logs).not.toContain("written by --apply");
  });

  test("an invalid --from semver is rejected — no silent 'nothing new'", async () => {
    const r = await run(tmp({ [CORE]: CORE_ENTRY }), ["--from", "latest", "--json"]);

    expect(r.exit).toBe(1);
    expect(r.errs).toContain("Invalid version format");
    expect(r.logLines).toEqual([]);
  });

  const WITH_INSTALLED = { [CORE]: CORE_ENTRY, [INSTALLED_PKG]: installed("0.190.0") };

  test.each<[string, Record<string, string>, string[], Partial<JsonReport>]>([
    [
      "installedVersion is the installed one, not an echo of --from",
      WITH_INSTALLED,
      ["--from", "0.165.0"],
      { currentVersion: "0.165.0", installedVersion: "0.190.0" },
    ],
    [
      "without --from both versions come from the installed package",
      WITH_INSTALLED,
      [],
      { currentVersion: "0.190.0", installedVersion: "0.190.0" },
    ],
    [
      "installedVersion is null when nothing is installed and --from is given",
      { [CORE]: CORE_ENTRY },
      ["--from", "0.165.0"],
      { installedVersion: null },
    ],
  ])("--json: %s", async (_name, files, args, versions) => {
    expect(await report(tmp(files), args)).toMatchObject(versions);
  });
});

describe("upgrade command — installed version comes from the repo's own package", () => {
  const CLI_CHANGES = `${HOISTED}/kumiko-cli/src/changes.json`;
  const CLI_ENTRY = JSON.stringify([{ version: "0.340.0", type: "fix", title: "cli fix" }]);
  const LOCKFILE = [
    "{",
    '  "packages": {',
    '    "@cosmicdrift/kumiko-bundled-features": ["@cosmicdrift/kumiko-bundled-features@0.345.0", "", {}],',
    '    "@cosmicdrift/kumiko-cli": ["@cosmicdrift/kumiko-cli@0.345.0", "", {}],',
    "  }",
    "}",
  ].join("\n");
  const ISOLATED_CONSUMER = {
    [`${HOISTED}/kumiko-cli/package.json`]: installed("0.345.0"),
    [CLI_CHANGES]: CLI_ENTRY,
    "bun.lock": LOCKFILE,
  };
  const PARENT_INSTALL = {
    [`${HOISTED}/kumiko-bundled-features/package.json`]: installed("0.999.0"),
  };
  const inWorktree = (files: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(files).map(([path, content]) => [`.wt/consumer/${path}`, content]),
    );

  test.each<[string, Record<string, string>, string, string | null]>([
    [
      "isolated linker: transitive bundled-features version is read from the own bun.lock",
      ISOLATED_CONSUMER,
      "",
      "0.345.0",
    ],
    [
      "a worktree inside a parent workspace ignores the parent's installed version",
      { ...PARENT_INSTALL, ...inWorktree(ISOLATED_CONSUMER) },
      ".wt/consumer",
      "0.345.0",
    ],
    [
      "without an own install or lockfile the parent's version is not borrowed",
      {
        ...PARENT_INSTALL,
        "consumer/.git": "gitdir: ../.git/worktrees/consumer",
        [`consumer/${CLI_CHANGES}`]: CLI_ENTRY,
      },
      "consumer",
      null,
    ],
    [
      "a workspace member walks up to the repo's workspace root but not beyond",
      {
        ...PARENT_INSTALL,
        ...inWorktree({
          "package.json": JSON.stringify({ name: "root", workspaces: ["apps/*"] }),
          "bun.lock": LOCKFILE,
          [CLI_CHANGES]: CLI_ENTRY,
          "apps/web/package.json": JSON.stringify({ name: "web" }),
        }),
      },
      ".wt/consumer/apps/web",
      "0.345.0",
    ],
    [
      "a prerelease lockfile pin keeps its suffix",
      {
        ...ISOLATED_CONSUMER,
        "bun.lock": LOCKFILE.replace(
          "kumiko-bundled-features@0.345.0",
          "kumiko-bundled-features@0.364.0-next.1",
        ),
      },
      "",
      "0.364.0-next.1",
    ],
  ])("%s", async (_name, files, subdir, version) => {
    const result = await report(join(tmp(files), subdir), ["--from", "0.300.0"]);
    expect(result.installedVersion).toBe(version);
  });

  test("changelog entries newer than the installed version are not pending", async () => {
    const workspace = tmp({
      [`${HOISTED}/kumiko-bundled-features/src/billing/changes.json`]: JSON.stringify([
        { version: "0.345.0", type: "fix", title: "installed fix" },
        { version: "0.350.0", type: "breaking", title: "not installed yet" },
      ]),
      ...inWorktree(ISOLATED_CONSUMER),
    });

    const titles = await pendingTitles(join(workspace, ".wt/consumer"), "0.344.0");

    expect(titles).toEqual(["installed fix"]);
  });
});

// Codemod scripts ship inside packages/feature-ast/src/scripts/codemod — the
// published @cosmicdrift/kumiko-feature-ast package.
const REAL_REPO_ROOT = join(import.meta.dir, "../../../..");
const REAL_CODEMOD_SRC = join(import.meta.dir, "../../../feature-ast/src");
const REAL_CODEMOD_PACKAGE_DIR = join(REAL_CODEMOD_SRC, "..");
const REAL_CODEMOD = "scripts/codemod/import-extensions.ts";

function breakingEntryWithCodemod(
  codemod: string | undefined,
  type: "breaking" | "improvement" = "breaking",
): string {
  const entry: Record<string, unknown> = {
    version: "0.167.0",
    type,
    title: "helper moved",
    migration: "import from /testing",
  };
  if (codemod !== undefined) entry["codemod"] = codemod;
  return JSON.stringify([entry]);
}

const LEGACY_IMPORT_FIXTURE = 'import { dep } from "./dep.js";\n\nexport const value = dep;\n';
const LEGACY_FILES = {
  "legacy-test-helper.ts": LEGACY_IMPORT_FIXTURE,
  "dep.ts": "export const dep = 1;\n",
};
const RAN_REAL_CODEMOD = { version: "0.167.0", codemod: REAL_CODEMOD, title: "helper moved" };
const APPLY_FROM_165 = ["--from", "0.165.0", "--apply"];

const runReal = (cwd: string, args: readonly string[]) =>
  run(cwd, args, { repoRoot: REAL_REPO_ROOT });
const apply = (cwd: string) => runReal(cwd, ["--apply"]);
const scriptsRoot = () =>
  tmp({
    "packages/feature-ast/src/scripts/codemod/ok.ts": "process.exit(0);\n",
    "packages/feature-ast/src/scripts/codemod/always-fail.ts": "process.exit(1);\n",
  });

describe("resolveCodemodScript", () => {
  test("resolves a real script under scripts/codemod/", () => {
    const resolved = resolveCodemodScript(REAL_REPO_ROOT, REAL_CODEMOD);
    expect(resolved).toBe(join(REAL_CODEMOD_SRC, REAL_CODEMOD));
  });

  test.each<[string, string | undefined]>([
    ["an absolute path", "/etc/passwd.ts"],
    ["traversal out of scripts/codemod/", "scripts/codemod/../../package.json.ts"],
    ["a relative path outside", "../outside/x.ts"],
    ["an undefined codemod field", undefined],
  ])("rejects %s", (_name, codemod) => {
    expect(resolveCodemodScript(REAL_REPO_ROOT, codemod)).toBeNull();
  });

  // README.md exists for real, so its rejection comes from the extension check, not existsSync.
  test.each<[string, string]>([
    ["a non-.ts file", "scripts/codemod/README.md"],
    ["a script that doesn't exist", "scripts/codemod/does-not-exist.ts"],
  ])("rejects %s", (_name, codemod) => {
    const root = tmp({ "scripts/codemod/README.md": "# Codemods\n" });

    expect(resolveCodemodScript(root, codemod)).toBeNull();
  });

  test("findPackageChangelogFiles follows workspace-symlinked @cosmicdrift packages", () => {
    const cwd = tmp({ "linked/framework/src/changes.json": "[]", "apps/web/package.json": "{}" });
    const scopeDir = join(cwd, HOISTED);
    mkdirSync(scopeDir, { recursive: true });
    symlinkSync(join(cwd, "linked/framework"), join(scopeDir, "kumiko-framework"), "dir");

    expect(findPackageChangelogFiles(join(cwd, "apps/web"))).toEqual([
      join(scopeDir, "kumiko-framework/src/changes.json"),
    ]);
  });

  test("findPackageChangelogFiles: a nearer package without changes.json still hides a farther one", () => {
    const cwd = tmp({
      [`${HOISTED}/kumiko-framework/src/changes.json`]: "[]",
      [`apps/web/${HOISTED}/kumiko-framework/package.json`]: "{}",
    });

    expect(findPackageChangelogFiles(join(cwd, "apps/web"))).toEqual([]);
  });

  test("findCodemodScriptsRoot resolves through a hoisted node_modules symlink", () => {
    const cwd = tmp({ "apps/web/package.json": "{}" });
    const nmPkgDir = join(cwd, HOISTED, "kumiko-feature-ast");
    mkdirSync(join(nmPkgDir, ".."), { recursive: true });
    symlinkSync(REAL_CODEMOD_SRC.replace(/\/src$/, ""), nmPkgDir, "dir");

    expect(findCodemodScriptsRoot(join(cwd, "apps/web"))).toBe(join(nmPkgDir, "src"));
    const resolved = resolveCodemodScript(join(cwd, "apps/web"), REAL_CODEMOD);
    expect(resolved).toBe(join(nmPkgDir, "src", REAL_CODEMOD));
  });
});

describe("upgrade command — --apply", () => {
  test.each<[string, Record<string, string>]>([
    ["of a breaking entry", { [CORE]: breakingEntryWithCodemod(REAL_CODEMOD) }],
    [
      "once when several features of one version name it",
      {
        [CORE]: breakingEntryWithCodemod(REAL_CODEMOD),
        "packages/bundled-features/src/files/changes.json": breakingEntryWithCodemod(REAL_CODEMOD),
      },
    ],
    ["of an improvement entry", { [CORE]: breakingEntryWithCodemod(REAL_CODEMOD, "improvement") }],
  ])("runs the real codemod %s and writes the marker", async (_name, changes) => {
    const cwd = tmp({ [INSTALLED_PKG]: installed("0.190.0"), ...changes, ...LEGACY_FILES });

    expect((await runReal(cwd, APPLY_FROM_165)).exit).toBe(0);

    const rewritten = read(cwd, "legacy-test-helper.ts");
    expect(rewritten).toContain('from "./dep.ts"');
    expect(rewritten).not.toContain('from "./dep.js"');
    expect(hasMarker(cwd)).toBe(true);
    const marker = readMarkerFile(cwd);
    expect(marker.version).toBe("0.190.0");
    expect(typeof marker.appliedAt).toBe("string");
    expect(marker.codemods).toEqual([RAN_REAL_CODEMOD]);
  });

  test("--dry-run runs a codemod from a node_modules-installed feature-ast package", async () => {
    const consumerRoot = tmp({
      [CORE]: breakingEntryWithCodemod(REAL_CODEMOD),
      "app.ts": "export const x = 1;\n",
    });
    const nmPkgDir = join(consumerRoot, HOISTED, "kumiko-feature-ast");
    mkdirSync(join(nmPkgDir, ".."), { recursive: true });
    symlinkSync(REAL_CODEMOD_PACKAGE_DIR, nmPkgDir, "dir");

    const args = [...APPLY_FROM_165, "--dry-run"];
    const r = await run(consumerRoot, args, { repoRoot: consumerRoot });

    expect(r.errLines).toEqual([]);
    expect(r.exit).toBe(0);
    expect(r.logs).toContain(`running ${REAL_CODEMOD} (dry-run)`);
    expect(hasMarker(consumerRoot)).toBe(false);
  });

  test("runs the codemod of the bin's own feature-ast, not the copy hoisted above", async () => {
    const script = "kumiko-feature-ast/src/scripts/codemod/report-copy.ts";
    const consumerRoot = tmp({
      [CORE]: breakingEntryWithCodemod("scripts/codemod/report-copy.ts"),
      [`${HOISTED}/${script}`]: 'console.log("hoisted copy");\n',
      "tools/kumiko-cli/bin/kumiko-upgrade.ts": "",
      [`tools/kumiko-cli/${HOISTED}/${script}`]: 'console.log("own copy");\n',
    });

    const r = await run(consumerRoot, [...APPLY_FROM_165, "--dry-run"], {
      codemodResolveFrom: join(consumerRoot, "tools/kumiko-cli/bin"),
    });

    expect(r.errLines).toEqual([]);
    expect(r.exit).toBe(0);
    expect(r.logs).toContain("own copy");
    expect(r.logs).not.toContain("hoisted copy");
  });

  test("--dry-run runs the codemod but changes nothing and writes no marker", async () => {
    const cwd = tmp({ [CORE]: breakingEntryWithCodemod(REAL_CODEMOD), ...LEGACY_FILES });

    const r = await runReal(cwd, [...APPLY_FROM_165, "--dry-run"]);

    expect(r.exit).toBe(0);
    expect(read(cwd, "legacy-test-helper.ts")).toBe(LEGACY_IMPORT_FIXTURE);
    expect(hasMarker(cwd)).toBe(false);
    expect(r.logs).toContain("[import-extensions] rewritable: 1 site(s) in 1 file(s)");
  });

  test.each<[string, string]>([
    ["a path-traversal codemod field", "../../../etc/passwd.ts"],
    ["a codemod script that doesn't exist", "scripts/codemod/does-not-exist.ts"],
  ])("rejects %s and writes no marker", async (_name, codemod) => {
    const cwd = tmp({
      [INSTALLED_PKG]: installed("0.190.0"),
      [CORE]: breakingEntryWithCodemod(codemod),
    });

    const r = await runReal(cwd, APPLY_FROM_165);

    expect(r.exit).toBe(1);
    expect(r.errs).toContain("invalid codemod path");
    expect(hasMarker(cwd)).toBe(false);
  });

  test("stops and writes no marker when the codemod script exits non-zero", async () => {
    const cwd = tmp({
      [INSTALLED_PKG]: installed("0.190.0"),
      [CORE]: breakingEntryWithCodemod("scripts/codemod/always-fail.ts"),
    });

    const r = await run(cwd, APPLY_FROM_165, { repoRoot: scriptsRoot() });

    expect(r.exit).toBe(1);
    expect(r.errs).toContain("scripts/codemod/always-fail.ts failed");
    expect(hasMarker(cwd)).toBe(false);
  });

  const OK_THEN_FAILING = JSON.stringify(
    [
      { version: "0.167.0", title: "first", codemod: "scripts/codemod/ok.ts" },
      { version: "0.168.0", title: "second", codemod: "scripts/codemod/always-fail.ts" },
    ].map((entry) => ({ ...entry, type: "breaking", migration: "m" })),
  );

  test("a partial marker after a failing codemod keeps open and resolved manuals", async () => {
    const open = { version: "0.160.0", title: "open before" };
    const resolved = { version: "0.150.0", title: "resolved before" };
    const resolution = {
      resolution: "migrated",
      reason: "done",
      resolvedAt: "2024-01-02T00:00:00Z",
    };
    const cwd = tmp({
      [INSTALLED_PKG]: installed("0.190.0"),
      [CORE]: OK_THEN_FAILING,
      [STATE]: stored("0.165.0", {
        pendingManual: [withId(open)],
        resolvedManual: [{ ...withId(resolved), ...resolution }],
      }),
    });

    const r = await run(cwd, ["--apply"], { repoRoot: scriptsRoot() });

    expect(r.exit).toBe(1);
    const marker = readMarkerFile(cwd);
    expect(marker.version).toBe("0.167.0");
    expect(marker.pendingManual).toEqual([withId(open)]);
    expect(marker.resolvedManual?.map((e) => e.id)).toEqual([
      manualEntryId(resolved.version, resolved.title),
    ]);
  });

  test("a failing later codemod keeps the marker of those that ran, so a re-run resumes", async () => {
    const cwd = tmp({ [INSTALLED_PKG]: installed("0.190.0"), [CORE]: OK_THEN_FAILING });
    const repoRoot = scriptsRoot();

    expect((await run(cwd, APPLY_FROM_165, { repoRoot })).exit).toBe(1);
    const marker = readMarkerFile(cwd);
    expect(marker.version).toBe("0.167.0");
    expect(marker.codemods).toEqual([
      { version: "0.167.0", codemod: "scripts/codemod/ok.ts", title: "first" },
    ]);

    const rerun = await run(cwd, ["--apply"], { repoRoot });
    expect(rerun.exit).toBe(1);
    expect(rerun.logs).toContain("running scripts/codemod/always-fail.ts");
    expect(rerun.logs).not.toContain("running scripts/codemod/ok.ts");
  });

  test("breaking changes without a codemod are reported as manual; marker still written", async () => {
    const cwd = tmp({
      [INSTALLED_PKG]: installed("0.190.0"),
      [CORE]: breakingEntryWithCodemod(undefined),
    });

    const r = await runReal(cwd, APPLY_FROM_165);

    expect(r.exit).toBe(0);
    expect(r.logs).toContain("no codemod, manual migration required");
    // Written so guard-upgrade-state is not stuck when only manuals/improvements remain.
    expect(hasMarker(cwd)).toBe(true);
  });

  test("a manualAfterCodemod entry runs the codemod and stays pending manual", async () => {
    const entry = {
      version: "0.167.0",
      type: "breaking",
      title: "partly automated",
      migration: "review the remaining sites",
      codemod: "scripts/codemod/ok.ts",
    };
    const cwd = tmp({
      [INSTALLED_PKG]: installed("0.190.0"),
      [CORE]: JSON.stringify([
        { ...entry, manualAfterCodemod: true },
        { ...entry, version: "0.168.0", title: "fully automated" },
      ]),
    });

    const r = await run(cwd, APPLY_FROM_165, { repoRoot: scriptsRoot() });

    expect(r.exit).toBe(0);
    const marker = readMarkerFile(cwd);
    expect(marker.codemods.map((ran) => (ran as { title: string }).title)).toEqual([
      "partly automated",
      "fully automated",
    ]);
    expect((marker.pendingManual ?? []).map((manual) => manual.title)).toEqual([
      "partly automated",
    ]);
  });

  const ONE_CODEMOD = {
    [CORE]: breakingEntryWithCodemod(REAL_CODEMOD),
    [INSTALLED_PKG]: installed("0.190.0"),
  };

  // The marker records the installed version, not the --from filter.
  test.each<[string]>([["0.170.0"], ["0.999.0"]])(
    "nothing pending with --from %s: reports up to date, bootstraps the marker",
    async (from) => {
      const cwd = tmp(ONE_CODEMOD);

      const r = await runReal(cwd, ["--from", from, "--apply"]);

      expect(r.exit).toBe(0);
      expect(r.logs).toContain("Nothing new since your version");
      expect(hasMarker(cwd)).toBe(true);
      const marker = readMarkerFile(cwd);
      expect(marker.version).toBe("0.190.0");
      expect(marker.codemods).toStrictEqual([]);
      expect(typeof marker.appliedAt).toBe("string");
    },
  );

  test("--from without any installed version exits 1 without writing a marker", async () => {
    const cwd = tmp({ [CORE]: breakingEntryWithCodemod(REAL_CODEMOD) });

    expect((await runReal(cwd, ["--from", "0.999.0", "--apply"])).exit).toBe(1);
    expect(hasMarker(cwd)).toBe(false);
  });

  test("--dir without a readable version exits 1 even when cwd has one", async () => {
    const cwd = tmp({ ...ONE_CODEMOD, "other/.git": "gitdir: elsewhere" });

    const r = await runReal(cwd, [...APPLY_FROM_165, "--dir", join(cwd, "other")]);

    expect(r.exit).toBe(1);
    expect(hasMarker(join(cwd, "other"))).toBe(false);
  });

  test("--dir that is not a directory exits 1 without writing a marker", async () => {
    const cwd = tmp({ [CORE]: breakingEntryWithCodemod(REAL_CODEMOD), "not-a-dir.txt": "x" });

    const r = await runReal(cwd, [...APPLY_FROM_165, "--dir", join(cwd, "not-a-dir.txt")]);

    expect(r.exit).toBe(1);
    expect(r.errs).toContain("not a directory");
    expect(hasMarker(cwd)).toBe(false);
  });

  test("nothing pending + --dry-run: reports up to date, writes no marker", async () => {
    const cwd = tmp({ [CORE]: breakingEntryWithCodemod(REAL_CODEMOD) });

    const r = await runReal(cwd, ["--from", "0.170.0", "--apply", "--dry-run"]);

    expect(r.exit).toBe(0);
    expect(r.logs).toContain("Nothing new since your version");
    expect(hasMarker(cwd)).toBe(false);
  });

  test("--dir targets a different directory than cwd", async () => {
    const cwd = tmp({ [CORE]: breakingEntryWithCodemod(REAL_CODEMOD) });
    const target = tmp({ ...LEGACY_FILES, [INSTALLED_PKG]: installed("0.190.0") });

    const r = await runReal(cwd, [...APPLY_FROM_165, "--dir", target]);

    expect(r.exit).toBe(0);
    expect(read(target, "legacy-test-helper.ts")).toContain('from "./dep.ts"');
    expect(hasMarker(target)).toBe(true);
  });
});

// Without --from the filter baseline is the recorded marker; using the installed version
// hid entries the marker never saw.
describe("upgrade command — filter baseline is the marker, not the installed version", () => {
  const withMarker = (markerContent: string) => ({
    [CORE]: breakingEntryWithCodemod(REAL_CODEMOD),
    [INSTALLED_PKG]: installed("0.190.0"),
    [STATE]: markerContent,
    ...LEGACY_FILES,
  });
  const manualOnly = (markerVersion: string, changes: readonly unknown[], version: string) =>
    tmp({
      [CORE]: JSON.stringify(changes),
      [INSTALLED_PKG]: installed(version),
      [STATE]: stored(markerVersion),
    });
  const MANUAL_311 = { version: "0.311.0", type: "breaking", title: "manual breaking change" };

  test("bare --apply with a marker below installed: the entry between is pending", async () => {
    const cwd = tmp(withMarker(stored("0.160.0")));

    const r = await apply(cwd);

    expect(r.exit).toBe(0);
    expect(r.logs).not.toContain("Nothing new since your version");
    expect(read(cwd, "legacy-test-helper.ts")).toContain('from "./dep.ts"');
    expect(readMarkerFile(cwd).version).toBe("0.190.0");
  });

  test("bare --apply with a corrupt marker exits 1 and leaves the marker untouched", async () => {
    const corrupt = "<<<<<<< HEAD\n{}\n";
    const cwd = tmp(withMarker(corrupt));

    const r = await apply(cwd);

    expect(r.exit).toBe(1);
    expect(r.errs).toContain("invalid .kumiko/upgrade-state.json");
    expect(read(cwd, STATE)).toBe(corrupt);
    expect(read(cwd, "legacy-test-helper.ts")).toBe(LEGACY_IMPORT_FIXTURE);
  });

  test("a manual breaking change: one run moves to installed and records it with id", async () => {
    const manual = { version: "0.185.0", title: "manual breaking change" };
    const fixEntry = { version: "0.188.0", type: "fix", title: "later fix" };
    const cwd = manualOnly("0.180.0", [{ ...manual, type: "breaking" }, fixEntry], "0.195.0");

    const r = await apply(cwd);

    expect(r.exit).toBe(0);
    expect(r.logs).toContain("no codemod, manual migration required");
    const marker = readMarkerFile(cwd);
    expect(marker.version).toBe("0.195.0");
    expect(marker.pendingManual).toEqual([withId(manual)]);
    expect(r.logs).toContain(`${manualEntryId("0.185.0", "manual breaking change")} · 0.185.0`);
    expect(r.logs).toContain("--resolve");
    expect(r.logs).not.toContain("run --apply again");
  });

  test("after one --apply with an open manual, `--from <marker> --json` sees nothing", async () => {
    const cwd = manualOnly("0.309.0", [MANUAL_311], "0.311.0");

    expect((await apply(cwd)).exit).toBe(0);
    const stamped = readMarkerFile(cwd);
    expect(stamped.version).toBe("0.311.0");

    const result = await report(cwd, ["--from", stamped.version]);
    expect(result.pending).toEqual([]);
    expect(result.pendingManual).toEqual(stamped.pendingManual ?? []);
  });

  test("a second --apply without new entries keeps the open manual entries", async () => {
    const cwd = manualOnly("0.309.0", [MANUAL_311], "0.311.0");
    await apply(cwd);
    const afterFirst = readMarkerFile(cwd);

    const second = await apply(cwd);

    expect(second.exit).toBe(0);
    expect(second.logs).toContain("Nothing new since your version");
    expect(readMarkerFile(cwd).pendingManual).toEqual(afterFirst.pendingManual);
    expect(second.logs).toContain("still open");
  });

  test("a legacy pendingManual entry without id gets the computed id", async () => {
    const legacy = { version: "0.305.0", title: "legacy entry" };
    const cwd = tmp({
      [CORE]: JSON.stringify([]),
      [INSTALLED_PKG]: installed("0.311.0"),
      [STATE]: stored("0.309.0", { pendingManual: [legacy] }),
    });

    await apply(cwd);

    expect(readMarkerFile(cwd).pendingManual).toEqual([withId(legacy)]);
  });

  test("same version, different titles: distinct ids; identical entries are deduplicated", async () => {
    const entry = (title: string) => ({ version: "0.311.0", type: "breaking", title });
    const changes = [entry("first"), entry("second"), entry("second")];
    const cwd = manualOnly("0.309.0", changes, "0.311.0");

    await apply(cwd);

    const titles = (readMarkerFile(cwd).pendingManual ?? []).map((e) => e.title);
    expect(titles).toEqual(["first", "second"]);
    expect(manualEntryId("0.311.0", "first")).not.toBe(manualEntryId("0.311.0", "second"));
    // Pinned: kumiko-guards derives ids for legacy markers with a copy of this scheme.
    expect(manualEntryId("0.305.0", "legacy entry")).toBe("0.305.0:14a7891a");
  });

  test("bare --apply with no marker (bootstrap): marker is written at installed", async () => {
    const cwd = tmp({
      [CORE]: breakingEntryWithCodemod(REAL_CODEMOD),
      "packages/framework/package.json": installed("0.170.0"),
    });

    const r = await apply(cwd);

    expect(r.exit).toBe(0);
    expect(r.logs).toContain("Nothing new since your version");
    expect(readMarkerFile(cwd).version).toBe("0.170.0");
  });

  test("--from wins over an existing marker", async () => {
    const cwd = tmp({
      [CORE]: JSON.stringify([
        { version: "0.175.0", type: "fix", title: "explicit-from-test-entry" },
      ]),
      [STATE]: stored("0.180.0"),
    });

    expect(await pendingTitles(cwd, "0.170.0")).toEqual(["explicit-from-test-entry"]);
  });
});

describe("changes.json codemod fields resolve to real published scripts", () => {
  test("every codemod field is a scripts/codemod/*.ts path that resolves to an existing published script", () => {
    const changesJsonFiles = [
      ...findPackageChangelogFiles(REAL_REPO_ROOT),
      ...findFeaturesDirs(REAL_REPO_ROOT).flatMap((dir) => findFeatureChangelogFiles(dir)),
    ];
    expect(changesJsonFiles.length).toBeGreaterThan(0);

    const publishedFileEntries = (
      JSON.parse(readFileSync(join(REAL_CODEMOD_PACKAGE_DIR, "package.json"), "utf-8")) as {
        readonly files: readonly string[];
      }
    ).files;

    const offenders: string[] = [];
    for (const file of changesJsonFiles) {
      const entries = JSON.parse(readFileSync(file, "utf-8")) as ReadonlyArray<{
        readonly version: string;
        readonly title: string;
        readonly codemod?: string;
      }>;
      for (const entry of entries) {
        if (typeof entry.codemod !== "string") continue;
        if (/\s/.test(entry.codemod)) {
          offenders.push(
            `${file} · ${entry.version} "${entry.title}": codemod is a shell command, not a path: "${entry.codemod}"`,
          );
          continue;
        }
        const resolved = resolveCodemodScript(REAL_REPO_ROOT, entry.codemod);
        if (resolved === null) {
          offenders.push(
            `${file} · ${entry.version} "${entry.title}": codemod path does not resolve: "${entry.codemod}"`,
          );
          continue;
        }
        // Resolving inside the git checkout proves nothing about the npm
        // tarball: the script must also sit under a package.json `files` entry.
        const relToPackage = relative(REAL_CODEMOD_PACKAGE_DIR, resolved);
        const shipped = publishedFileEntries.some(
          (entryPath) => relToPackage === entryPath || relToPackage.startsWith(`${entryPath}/`),
        );
        if (!shipped) {
          offenders.push(
            `${file} · ${entry.version} "${entry.title}": ${relToPackage} is not covered by package.json "files"`,
          );
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});

describe("upgrade command — --resolve", () => {
  const OPEN_FIRST = { version: "0.311.0", title: "first manual change" };
  const OPEN_SECOND = { version: "0.311.0", title: "second manual change" };
  const OPEN_SINGLE = { version: "0.312.0", title: "single manual change" };

  function markerWithOpen(pendingManual = [OPEN_FIRST, OPEN_SECOND, OPEN_SINGLE].map(withId)) {
    const codemods = [{ version: "0.300.0", codemod: "scripts/codemod/x.ts", title: "x" }];
    return stored("0.312.0", { codemods, pendingManual });
  }

  const fixture = () =>
    tmp({
      [CORE]: JSON.stringify([
        { version: "0.312.0", type: "breaking", title: "single manual change" },
      ]),
      [INSTALLED_PKG]: installed("0.312.0"),
      [STATE]: markerWithOpen(),
    });

  const resolve = (cwd: string, args: readonly string[]) => runReal(cwd, ["--resolve", ...args]);

  test("by full id: moves the entry to resolvedManual, leaves the rest of the marker", async () => {
    const cwd = fixture();
    const before = readMarkerFile(cwd);
    const id = manualEntryId("0.311.0", "first manual change");

    expect((await resolve(cwd, [id, "--reason", "done by hand"])).exit).toBe(0);

    const after = readMarkerFile(cwd);
    expect(after.version).toBe(before.version);
    expect(after.appliedAt).toBe(before.appliedAt);
    expect(after.codemods).toEqual(before.codemods);
    expect(after.pendingManual?.map((e) => e.title)).toEqual([
      "second manual change",
      "single manual change",
    ]);
    expect(after.resolvedManual).toEqual([
      expect.objectContaining({
        id,
        resolution: "migrated",
        reason: "done by hand",
        resolvedAt: expect.any(String),
      }),
    ]);
  });

  test("strips control characters from marker titles before printing them", async () => {
    const tampered = { version: "0.311.0", title: "evil\u001b[2J title" };
    const cwd = tmp({
      [CORE]: "[]",
      [INSTALLED_PKG]: installed("0.312.0"),
      [STATE]: markerWithOpen([withId(OPEN_SINGLE), withId(tampered)]),
    });

    const r = await resolve(cwd, ["0.312.0", "--reason", "migrated"]);

    expect(r.exit).toBe(0);
    expect(r.logs).toContain("evil[2J title");
    expect(r.logs).not.toContain("\u001b");
  });

  test("resolves by a version that has exactly one open entry", async () => {
    const cwd = fixture();

    expect((await resolve(cwd, ["0.312.0", "--reason", "migrated"])).exit).toBe(0);
    expect(readMarkerFile(cwd).pendingManual?.map((e) => e.version)).toEqual([
      "0.311.0",
      "0.311.0",
    ]);
  });

  const AMBIGUOUS_IDS = [OPEN_FIRST, OPEN_SECOND].map((entry) => withId(entry).id);

  test.each<[string, string, string[]]>([
    ["an ambiguous version lists the ids", "0.311.0", AMBIGUOUS_IDS],
    ["an unknown ref fails all-or-nothing beside a valid one", "0.312.0,0.999.0", ["0.999.0"]],
  ])("%s and writes nothing", async (_name, ref, expectedErrors) => {
    const cwd = fixture();
    const before = read(cwd, STATE);

    const r = await resolve(cwd, [ref, "--reason", "x"]);

    expect(r.exit).toBe(1);
    for (const expected of expectedErrors) expect(r.errs).toContain(expected);
    expect(read(cwd, STATE)).toBe(before);
  });

  test("--not-applicable records the resolution as not-applicable", async () => {
    const cwd = fixture();
    const args = ["0.312.0", "--reason", "we do not use it", "--not-applicable"];

    expect((await resolve(cwd, args)).exit).toBe(0);
    expect(readMarkerFile(cwd).resolvedManual?.[0]?.resolution).toBe("not-applicable");
  });

  test.each<[string, string[]]>([
    ["missing", []],
    ["empty", ["--reason", "   "]],
    ["too long", ["--reason", "x".repeat(501)]],
  ])("a %s --reason is rejected without writing", async (_name, reasonArgs) => {
    const cwd = fixture();
    const before = read(cwd, STATE);

    expect((await resolve(cwd, ["0.312.0", ...reasonArgs])).exit).toBe(1);
    expect(read(cwd, STATE)).toBe(before);
  });

  test.each<[string]>([["--apply"], ["--dry-run"]])(
    "--resolve cannot be combined with %s and writes nothing",
    async (flag) => {
      const cwd = fixture();
      const before = read(cwd, STATE);

      const r = await resolve(cwd, ["0.312.0", "--reason", "x", flag]);

      expect(r.exit).toBe(1);
      expect(r.errs).toContain(flag);
      expect(read(cwd, STATE)).toBe(before);
    },
  );

  test("without a marker there is nothing to resolve", async () => {
    const cwd = tmp({ [CORE]: "[]" });

    expect((await resolve(cwd, ["0.312.0", "--reason", "x"])).exit).toBe(1);
    expect(hasMarker(cwd)).toBe(false);
  });

  test("a resolved id does not come back on the next --apply", async () => {
    const cwd = fixture();
    await resolve(cwd, ["0.312.0", "--reason", "migrated"]);

    expect((await runReal(cwd, ["--apply", "--from", "0.311.0"])).exit).toBe(0);

    const after = readMarkerFile(cwd);
    expect(after.pendingManual?.map((e) => e.title)).toEqual([
      "first manual change",
      "second manual change",
    ]);
    expect(after.resolvedManual?.map((e) => e.id)).toEqual([
      manualEntryId("0.312.0", "single manual change"),
    ]);
  });

  test("the plain report lists the open manual migrations from the marker", async () => {
    const r = await runReal(fixture(), []);

    expect(r.logs).toContain(
      `${manualEntryId("0.311.0", "first manual change")} · 0.311.0 · first manual change`,
    );
  });
});

describe("upgrade command — --apply: one run, open manual entries survive", () => {
  const INSTALLED = "0.349.0";
  const OLD_OPEN = { version: "0.346.0", title: "old manual change" };
  const NEW_MANUAL = { version: "0.348.0", title: "new manual change" };

  const fixture = (markerVersion: string, changes: readonly unknown[]) =>
    tmp({
      [INSTALLED_PKG]: installed(INSTALLED),
      [CORE]: JSON.stringify(changes),
      [STATE]: stored(markerVersion, { pendingManual: [withId(OLD_OPEN)] }),
      ...LEGACY_FILES,
    });

  const manualBreaking = (entry: ManualRef) => ({
    ...entry,
    type: "breaking",
    migration: "by hand",
  });

  test("marker already at the installed version: version and open entry stay", async () => {
    const cwd = fixture(INSTALLED, []);
    const before = readMarkerFile(cwd);

    expect((await apply(cwd)).exit).toBe(0);

    const after = readMarkerFile(cwd);
    expect(after.version).toBe(INSTALLED);
    expect(after.pendingManual).toEqual(before.pendingManual);
  });

  test("one new manual entry: one run reaches installed and keeps the old entry", async () => {
    const cwd = fixture("0.345.0", [manualBreaking(NEW_MANUAL)]);

    expect((await apply(cwd)).exit).toBe(0);

    const after = readMarkerFile(cwd);
    expect(after.version).toBe(INSTALLED);
    expect(after.pendingManual).toEqual([withId(OLD_OPEN), withId(NEW_MANUAL)]);
  });

  test("codemod plus manual entries: deduplicated, a second run changes nothing", async () => {
    const codemodEntry = {
      version: "0.347.0",
      type: "breaking",
      title: "helper moved",
      migration: "import from /testing",
      codemod: REAL_CODEMOD,
    };
    const manuals = [manualBreaking(NEW_MANUAL), manualBreaking(OLD_OPEN)];
    const cwd = fixture("0.345.0", [codemodEntry, ...manuals]);

    expect((await apply(cwd)).exit).toBe(0);
    const first = readMarkerFile(cwd);
    expect(first.version).toBe(INSTALLED);
    expect(first.pendingManual).toEqual([withId(OLD_OPEN), withId(NEW_MANUAL)]);
    expect(first.codemods).toEqual([
      { version: "0.347.0", codemod: REAL_CODEMOD, title: "helper moved" },
    ]);

    expect((await apply(cwd)).exit).toBe(0);
    const second = readMarkerFile(cwd);
    expect(second.version).toBe(INSTALLED);
    expect(second.pendingManual).toEqual(first.pendingManual);
  });

  test("manual entries at or below the marker version are not newly opened", async () => {
    const cwd = fixture("0.347.0", [
      manualBreaking({ version: "0.344.0", title: "already past" }),
      manualBreaking({ version: "0.347.0", title: "at the marker" }),
    ]);

    expect((await apply(cwd)).exit).toBe(0);
    expect(readMarkerFile(cwd).pendingManual).toEqual([withId(OLD_OPEN)]);
  });
});

describe("upgrade command — --apply: affects scan resolves untouched breaking entries", () => {
  const INSTALLED = "0.349.0";
  const ENTRY = { version: "0.348.0", title: "fooBar renamed" };
  const entryId = manualEntryId(ENTRY.version, ENTRY.title);

  type AffectsFixture = { affects?: string[]; appFiles?: Record<string, string> };

  function fixture({ affects, appFiles }: AffectsFixture): string {
    const change = { ...ENTRY, type: "breaking", migration: "rename it by hand", affects };
    const cwd = tmp({
      [INSTALLED_PKG]: installed(INSTALLED),
      [CORE]: JSON.stringify([change]),
      [STATE]: stored("0.345.0"),
      "app.ts": "export const unrelated = 1;\n",
      ...appFiles,
    });
    Bun.spawnSync(["git", "init", "-q"], { cwd });
    return cwd;
  }

  test("an entry whose affects appear nowhere in the app resolves as not-applicable", async () => {
    const cwd = fixture({ affects: ["fooBar"] });

    const r = await apply(cwd);

    expect(r.exit).toBe(0);
    const marker = readMarkerFile(cwd);
    expect(marker.pendingManual ?? []).toEqual([]);
    expect(marker.resolvedManual).toEqual([
      expect.objectContaining({ id: entryId, resolution: "not-applicable" }),
    ]);
    expect(marker.resolvedManual?.[0]?.reason).toContain('"fooBar"');
    expect(r.logs).toContain("fooBar renamed: not applicable");
  });

  test.each<[string, AffectsFixture]>([
    [
      "an untracked app file that mentions an affects entry",
      { affects: ["fooBar"], appFiles: { "src/feature.ts": "export const x = fooBar();\n" } },
    ],
    ["an entry without affects", {}],
  ])("%s stays pending", async (_name, options) => {
    const cwd = fixture(options);

    expect((await apply(cwd)).exit).toBe(0);

    const marker = readMarkerFile(cwd);
    expect(marker.pendingManual?.map((entry) => entry.id)).toEqual([entryId]);
    expect(marker.resolvedManual ?? []).toEqual([]);
  });
});

describe("upgrade command — CHANGELOG.md, --verbose and repeated --apply", () => {
  const INSTALLED = "0.349.0";
  const MANUAL = {
    version: "0.348.0",
    type: "breaking",
    title: "new manual change",
    detail: "The option moved.\nSecond line.",
    migration: "rename it by hand",
  };
  const CODEMOD_ENTRY = {
    version: "0.347.0",
    type: "breaking",
    title: "helper moved",
    migration: "import from /testing",
    codemod: REAL_CODEMOD,
  };

  const fixture = (extra: Record<string, string> = {}) =>
    tmp({
      [INSTALLED_PKG]: installed(INSTALLED),
      [CORE]: JSON.stringify([CODEMOD_ENTRY, MANUAL]),
      [STATE]: stored("0.345.0"),
      ...LEGACY_FILES,
      ...extra,
    });

  const readChangelog = (cwd: string) => read(cwd, "CHANGELOG.md");

  test("--apply writes one section per bump with breaking titles, manual status and codemods", async () => {
    const cwd = fixture();

    expect((await apply(cwd)).exit).toBe(0);

    const changelog = readChangelog(cwd);
    expect(changelog).toStartWith("# Changelog\n");
    expect(changelog).toContain("## [0.349.0] - ");
    expect(changelog).toContain("@cosmicdrift/kumiko-*: 0.345.0 → 0.349.0");
    expect(changelog).toContain("- 0.347.0 · helper moved");
    expect(changelog).toContain(
      `- [open] ${manualEntryId(MANUAL.version, MANUAL.title)} · 0.348.0 · new manual change`,
    );
    expect(changelog).toContain(`- 0.347.0 · ${REAL_CODEMOD} · helper moved`);
  });

  test("the CHANGELOG section runs from the marker version to the installed version", async () => {
    const cwd = tmp({
      [INSTALLED_PKG]: installed("0.374.0"),
      [CORE]: JSON.stringify([{ ...MANUAL, version: "0.372.0" }]),
      [STATE]: stored("0.370.0"),
    });

    expect((await apply(cwd)).exit).toBe(0);

    const changelog = readChangelog(cwd);
    expect(changelog).toContain("0.370.0 → 0.374.0");
    expect(changelog).not.toContain("0.374.0 → 0.374.0");
  });

  test("codemods accumulate in the marker over two bumps without duplicates", async () => {
    const cwd = fixture();
    await apply(cwd);
    const secondCodemod = { ...CODEMOD_ENTRY, version: "0.352.0", title: "helper moved again" };
    writeFileSync(join(cwd, CORE), JSON.stringify([CODEMOD_ENTRY, MANUAL, secondCodemod]));
    writeFileSync(join(cwd, INSTALLED_PKG), installed("0.355.0"));

    expect((await apply(cwd)).exit).toBe(0);
    expect((await apply(cwd)).exit).toBe(0);

    expect(readMarkerFile(cwd).codemods).toEqual([
      { version: "0.347.0", codemod: REAL_CODEMOD, title: "helper moved" },
      { version: "0.352.0", codemod: REAL_CODEMOD, title: "helper moved again" },
    ]);
  });

  test("a second --apply leaves CHANGELOG.md and the applied codemods as they are", async () => {
    const cwd = fixture();
    await apply(cwd);
    const changelogAfterFirst = readChangelog(cwd);
    const markerAfterFirst = readMarkerFile(cwd);

    expect((await apply(cwd)).exit).toBe(0);

    expect(readChangelog(cwd)).toBe(changelogAfterFirst);
    expect(markerAfterFirst.codemods).toHaveLength(1);
    expect(readMarkerFile(cwd).codemods).toEqual(markerAfterFirst.codemods);
  });

  test("re-running the same bump replaces its section instead of duplicating it", async () => {
    const cwd = fixture();
    await apply(cwd);
    writeFileSync(join(cwd, STATE), stored("0.345.0"));

    expect((await apply(cwd)).exit).toBe(0);

    expect(readChangelog(cwd).match(/^## \[0\.349\.0\]/gm)).toHaveLength(1);
  });

  test("a new section goes on top of an existing CHANGELOG.md and keeps its other text", async () => {
    const older = "## [0.340.0] - 2024-01-01\n\n### Changed\n\n- older bump\n";
    const cwd = fixture({ "CHANGELOG.md": `# My app changes\n\nOwn intro.\n\n${older}` });

    await apply(cwd);

    const changelog = readChangelog(cwd);
    expect(changelog).toStartWith("# My app changes\n\nOwn intro.\n");
    expect(changelog.indexOf("## [0.349.0]")).toBeLessThan(changelog.indexOf("## [0.340.0]"));
    expect(changelog).toContain("- older bump");
  });

  test("no CHANGELOG.md is written when nothing is pending", async () => {
    const cwd = tmp({ [INSTALLED_PKG]: installed(INSTALLED), [CORE]: JSON.stringify([]) });

    expect((await apply(cwd)).exit).toBe(0);

    expect(existsSync(join(cwd, "CHANGELOG.md"))).toBe(false);
  });

  test("--verbose prints detail and migration of the open manual entries, the default does not", async () => {
    const cwd = tmp({
      [INSTALLED_PKG]: installed(INSTALLED),
      [CORE]: JSON.stringify([MANUAL]),
      [STATE]: stored(INSTALLED, {
        pendingManual: [withId({ version: MANUAL.version, title: MANUAL.title })],
      }),
    });

    const quietText = (await run(cwd, [])).logs;
    const verboseText = (await run(cwd, ["--verbose"])).logs;

    expect(quietText).toContain("1 manual migration(s) still open");
    expect(quietText).not.toContain("The option moved.");
    expect(verboseText).toContain("The option moved. Second line.");
    expect(verboseText).toContain("→ Migration: rename it by hand");
  });
});
