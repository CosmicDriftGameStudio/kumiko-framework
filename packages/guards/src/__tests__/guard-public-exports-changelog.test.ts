import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Project } from "ts-morph";
import { readBaseBaseline } from "../_lib/public-exports-baseline";
import {
  compareVersionsLocal,
  isCoveredByChangelog,
  isCoveredByPendingChangeset,
  loadChangesetParser,
  loadPendingBreakingChanges,
  mentionsExportName,
  owningChangelogPath,
  pendingBreakingChangesIn,
  pendingFeaturesFor,
} from "../_lib/public-exports-coverage";
import {
  diffExports,
  evaluatePublicExportsChangelog,
  exportNamesForEntry,
  runPublicExportsChangelogCli,
  writeBaseline,
} from "../guard-public-exports-changelog";
import { useTempDirs, writeFiles } from "./source-fixtures";

const REAL_FRAMEWORK_ROOT = join(import.meta.dir, "../../../..");
const BASELINE_FILE = ".kumiko-public-exports-baseline.json";
const PKG = "packages/framework";
const AUTH_ENTRY = `${PKG}/src/auth/index.ts`;
const CHANGELOG = `${PKG}/src/changes.json`;
const LOGIN = "export const login = () => 1;\n";
const LOGIN_AND_LOGOUT = `${LOGIN}export const logout = () => 2;\n`;

const tempDir = useTempDirs();
const diskProject = () => new Project({ useInMemoryFileSystem: false });

const frozen = (packages: Record<string, Record<string, string[]>>, asOfVersion = "1.0.0") => ({
  format: 1,
  generated: "2026-01-01",
  asOfVersion,
  packages,
});
const BOTH_FROZEN = frozen({ framework: { "./auth": ["login", "logout"] } });

const authPackage = (version: string): string =>
  JSON.stringify({
    name: "@cosmicdrift/kumiko-framework",
    version,
    exports: { "./auth": { types: "./src/auth/index.ts", default: "./src/auth/index.ts" } },
  });

// A mini framework package with one "./auth" entry, optionally with a frozen baseline.
function frameworkRepo(options: { source?: string; version?: string; baseline?: unknown }) {
  const { source = LOGIN, version = "1.5.0", baseline } = options;
  const cwd = tempDir("public-exports-", {
    [`${PKG}/package.json`]: authPackage(version),
    [AUTH_ENTRY]: source,
  });
  const baselinePath = join(cwd, BASELINE_FILE);
  if (baseline !== undefined) writeFileSync(baselinePath, JSON.stringify(baseline));
  return { cwd, project: diskProject(), baselinePath };
}

const breakingChangelog = (version: string): string =>
  JSON.stringify([
    {
      version,
      type: "breaking",
      title: "logout removed",
      migration: "use login() lifecycle instead",
    },
  ]);

const writtenBaseline = (baselinePath: string) => JSON.parse(readFileSync(baselinePath, "utf-8"));

describe("exportNamesForEntry", () => {
  test("collects export names from a simple file, sorted", () => {
    const source = "export const foo = 1;\nexport function bar() {}\n";
    const dir = tempDir("public-exports-entry-", { "entry.ts": source });
    expect(exportNamesForEntry(diskProject(), join(dir, "entry.ts"))).toEqual(["bar", "foo"]);
  });

  test("resolves re-exports through a barrel (export * from)", () => {
    const dir = tempDir("public-exports-barrel-", {
      "inner.ts": "export const innerThing = 1;\n",
      "index.ts": 'export * from "./inner";\nexport const ownThing = 2;\n',
    });
    const names = exportNamesForEntry(diskProject(), join(dir, "index.ts"));
    expect(names).toEqual(["innerThing", "ownThing"]);
  });
});

describe("diffExports", () => {
  type Surface = Record<string, Record<string, string[]>>;
  test("nothing missing → no findings", () => {
    const baseline = { framework: { "./auth": ["Foo", "bar"] } };
    expect(diffExports(baseline, baseline)).toEqual([]);
  });

  test.each<[string, Surface, Surface, string, string, string[]]>([
    [
      "one name missing from a key",
      { framework: { "./auth": ["Foo", "bar"] } },
      { framework: { "./auth": ["Foo"] } },
      "framework",
      "./auth",
      ["bar"],
    ],
    [
      "a whole key disappeared",
      { framework: { "./auth": ["Foo", "bar"], "./api": ["Baz"] } },
      { framework: { "./api": ["Baz"] } },
      "framework",
      "./auth",
      ["Foo", "bar"],
    ],
    [
      "current does not know the package at all",
      { "bundled-features": { "./audit": ["AuditLog"] } },
      {},
      "bundled-features",
      "./audit",
      ["AuditLog"],
    ],
  ])("%s", (_name, baseline, current, pkg, key, names) => {
    expect(diffExports(baseline, current)).toEqual([{ pkg, key, names }]);
  });
});

describe("owningChangelogPath", () => {
  test.each<[Parameters<typeof owningChangelogPath>[0], string, string]>([
    ["framework", "./auth", "packages/framework/src/changes.json"],
    ["framework", "./api", "packages/framework/src/changes.json"],
    ["bundled-features", "./audit/web", "packages/bundled-features/src/audit/changes.json"],
    ["bundled-features", "./audit", "packages/bundled-features/src/audit/changes.json"],
  ])("%s %s → %s", (pkg, key, path) => {
    expect(owningChangelogPath(pkg, key)).toBe(path);
  });
});

describe("compareVersionsLocal", () => {
  test("equal versions compare to 0", () => {
    expect(compareVersionsLocal("1.2.3", "1.2.3")).toBe(0);
  });

  test("numeric per-segment compare (not lexicographic)", () => {
    expect(compareVersionsLocal("1.10.0", "1.2.0")).toBeGreaterThan(0);
    expect(compareVersionsLocal("1.2.0", "1.10.0")).toBeLessThan(0);
  });

  test("a prerelease sorts below its release, canaries by timestamp", () => {
    expect(compareVersionsLocal("1.0.0-rc.1", "1.0.0")).toBeLessThan(0);
    const canary = "0.425.0-next-20261118090000-abc1234";
    expect(compareVersionsLocal(canary, "0.424.1")).toBeGreaterThan(0);
    const earlier = "0.425.0-next-20261118090000-ffff000";
    const later = "0.425.0-next-20261118143000-0000abc";
    expect(compareVersionsLocal(earlier, later)).toBeLessThan(0);
  });
});

describe("isCoveredByChangelog", () => {
  const breaking = (version: string, title?: string) => ({
    type: "breaking",
    version,
    ...(title !== undefined && { title }),
  });

  test.each<[string, Parameters<typeof isCoveredByChangelog>[0], boolean]>([
    ["no entry", [], false],
    ["only a higher improvement (wrong type)", [{ type: "improvement", version: "2.0.0" }], false],
    ["a breaking entry below asOfVersion", [breaking("0.9.0")], false],
    // Production case: the fix's own entry lands at the still-unbumped current version.
    ["a breaking entry at exactly asOfVersion", [breaking("1.0.0")], true],
    ["a breaking entry above asOfVersion", [breaking("1.0.1")], true],
  ])("%s → %p", (_name, entries, covered) => {
    expect(isCoveredByChangelog(entries, "1.0.0")).toBe(covered);
  });

  test.each<[string, boolean]>([
    ["unrelated API change", false],
    ["logout removed from auth", true],
  ])("breaking entry titled '%s' covers a dropped logout: %p", (title, covered) => {
    const entries = [breaking("1.0.0", title)];
    expect(isCoveredByChangelog(entries, "1.0.0", ["logout"])).toBe(covered);
  });
});

describe("evaluatePublicExportsChangelog — end to end", () => {
  const evaluate = (repo: { cwd: string; project: Project; baselinePath: string }) =>
    evaluatePublicExportsChangelog({ ...repo, mode: "check" });
  // `logout` disappeared compared to the baseline, as after a rename.
  const renamedRepo = () => frameworkRepo({ source: LOGIN, baseline: BOTH_FROZEN });

  test("a renamed export without a matching breaking entry is a finding", () => {
    const result = evaluate(renamedRepo());

    expect(result.findings).toHaveLength(1);
    const finding = result.findings[0]!;
    expect(finding.names).toEqual(["logout"]);
    expect(finding.changelogPath).toBe(CHANGELOG);
    expect(() => JSON.parse(finding.snippet)).not.toThrow();
    expect(JSON.parse(finding.snippet)).toMatchObject({ type: "breaking", version: "1.5.0" });
    expect(finding.cliHint).toContain(".changeset/");
    expect(finding.cliHint).toContain("feature: framework");
    expect(finding.cliHint).toContain("logout");
    expect(finding.cliHint).toContain("--write-baseline");
  });

  test("a matching breaking entry is still a finding until the baseline is refrozen", () => {
    const repo = renamedRepo();
    writeFiles(repo.cwd, { [CHANGELOG]: breakingChangelog("1.5.0") });
    expect(evaluate(repo).findings).toHaveLength(1);
  });

  test("no baseline file → missing status, not silently green", () => {
    const result = evaluate(frameworkRepo({ version: "1.0.0" }));
    expect(result.baselineStatus).toBe("missing");
    expect(result.findings).toEqual([]);
  });

  test("check mode without a baseline fails the CLI and points at --write-baseline", async () => {
    const cwd = tempDir("public-exports-cli-nobaseline-", {
      "package.json": JSON.stringify({ name: "kumiko-framework" }),
      "bun.lock": "{}",
      "kumiko.json": JSON.stringify({
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      }),
      "tsconfig.json": JSON.stringify({ compilerOptions: {} }),
      [`${PKG}/package.json`]: JSON.stringify({
        version: "1.0.0",
        exports: { ".": "./src/index.ts" },
      }),
      [`${PKG}/src/index.ts`]: "export const x = 1;\n",
    });
    const errors: string[] = [];
    const originalError = console.error;
    try {
      console.error = (msg: unknown) => {
        errors.push(String(msg));
      };
      expect(await runPublicExportsChangelogCli([], cwd)).toBe(1);
      expect(errors.join("\n")).toContain("--write-baseline");
    } finally {
      console.error = originalError;
    }
  });

  test("--no-baseline mode always returns clean, regardless of drift", () => {
    const result = evaluatePublicExportsChangelog({ ...renamedRepo(), mode: "no-baseline" });
    expect(result.baselineStatus).toBe("skipped");
    expect(result.findings).toEqual([]);
  });

  test("a missing bundled-features package is skipped, not treated as all-exports-removed", () => {
    const repo = frameworkRepo({ source: LOGIN_AND_LOGOUT, baseline: BOTH_FROZEN });
    const result = evaluate(repo);
    expect(result.scans.map((s) => s.pkg)).toEqual(["framework"]);
    expect(result.findings).toEqual([]);
  });
});

// The ratchet gate: refreezing the baseline to drop a name needs a qualifying breaking entry
// against the OLD baseline's asOfVersion, or the write is refused.
describe("writeBaseline", () => {
  const droppedLogout = () => frameworkRepo({ baseline: BOTH_FROZEN });
  type ChangesetSpec = { type?: string; feature?: string; title?: string; migration?: string };

  async function pendingFrom(cwd: string, spec: ChangesetSpec) {
    const { type = "breaking", feature = "framework" } = spec;
    const { title = "Drop logout", migration = "use login" } = spec;
    const affects = type === "breaking" ? "affects: all\n" : "";
    writeFiles(cwd, {
      ".changeset/drop.md": `---\n"@cosmicdrift/kumiko-framework": minor\n---\n\n${title}\n\n<!-- kumiko-changes\nfeature: ${feature}\ntype: ${type}\ntitle: ${title}\nmigration: ${migration}\n${affects}-->\n`,
    });
    const parse = await loadChangesetParser(REAL_FRAMEWORK_ROOT);
    return pendingBreakingChangesIn(join(cwd, ".changeset"), parse);
  }

  test("accepts a drop covered by an open breaking changeset of the owning feature", async () => {
    const { cwd, project, baselinePath } = droppedLogout();
    const pending = await pendingFrom(cwd, {});
    expect(writeBaseline(cwd, project, baselinePath, pending)).toBe(0);
    expect(writtenBaseline(baselinePath).packages.framework["./auth"]).toEqual(["login"]);
  });

  const UNRELATED = "Session handling changed";
  test.each<[string, ChangesetSpec, number]>([
    [
      "refuses a breaking changeset that does not name the dropped export",
      { title: UNRELATED, migration: "log in again" },
      1,
    ],
    [
      "accepts a breaking changeset naming the dropped export only in its migration",
      { title: UNRELATED, migration: "replace logout with login" },
      0,
    ],
    ["refuses a breaking changeset of another feature", { feature: "audit" }, 1],
  ])("%s", async (_name, spec, exitCode) => {
    const { cwd, project, baselinePath } = droppedLogout();
    const pending = await pendingFrom(cwd, spec);
    expect(writeBaseline(cwd, project, baselinePath, pending)).toBe(exitCode);
  });

  test("refuses when the open changeset is not breaking", async () => {
    const { cwd, project, baselinePath } = droppedLogout();
    const pending = await pendingFrom(cwd, { type: "improvement" });
    expect(pending.size).toBe(0);
    expect(writeBaseline(cwd, project, baselinePath, pending)).toBe(1);
  });

  test("loadPendingBreakingChanges loads the real parser from the framework root", async () => {
    const pending = await loadPendingBreakingChanges(REAL_FRAMEWORK_ROOT);
    expect(pending.has("feature-without-changeset")).toBe(false);
  });

  test("loadPendingBreakingChanges fails loudly when the parser module is missing", async () => {
    const cwd = tempDir("public-exports-noparser-");
    await expect(loadPendingBreakingChanges(cwd)).rejects.toThrow("changeset parser not found");
  });

  test("refuses to drop a name when no qualifying breaking entry exists", () => {
    const { cwd, project, baselinePath } = droppedLogout();
    expect(writeBaseline(cwd, project, baselinePath)).toBe(1);
    const written = writtenBaseline(baselinePath);
    expect(written.packages.framework["./auth"]).toEqual(["login", "logout"]);
  });

  test("drops the name when a qualifying breaking entry exists", () => {
    const { cwd, project, baselinePath } = droppedLogout();
    writeFiles(cwd, { [CHANGELOG]: breakingChangelog("1.0.0") });
    expect(writeBaseline(cwd, project, baselinePath)).toBe(0);
    const written = writtenBaseline(baselinePath);
    expect(written.packages.framework["./auth"]).toEqual(["login"]);
    expect(written.asOfVersion).toBe("1.5.0");
  });

  test("preserves the baseline section of a package absent from this run's scans", () => {
    // A partial checkout without packages/bundled-features/package.json.
    const audit = { "./audit": ["AuditLog"] };
    const baseline = frozen({ ...BOTH_FROZEN.packages, "bundled-features": audit }, "1.5.0");
    const { cwd, project, baselinePath } = frameworkRepo({ source: LOGIN_AND_LOGOUT, baseline });
    expect(writeBaseline(cwd, project, baselinePath)).toBe(0);
    const written = writtenBaseline(baselinePath);
    expect(written.packages["bundled-features"]).toEqual(audit);
    expect(written.packages.framework["./auth"]).toEqual(["login", "logout"]);
  });

  test("without a prior baseline it bootstraps without any changelog entry", () => {
    const { cwd, project, baselinePath } = frameworkRepo({
      source: LOGIN_AND_LOGOUT,
      version: "1.0.0",
    });
    expect(writeBaseline(cwd, project, baselinePath)).toBe(0);
    const written = writtenBaseline(baselinePath);
    expect(written.packages.framework["./auth"]).toEqual(["login", "logout"]);
  });
});

describe("runPublicExportsChangelogCli — consumer repo", () => {
  test("no framework root resolvable → hint and exit 0, nothing scanned", async () => {
    expect(await runPublicExportsChangelogCli([], tempDir("public-exports-consumer-"))).toBe(0);
  });

  test("unknown flag → exit 1", async () => {
    expect(await runPublicExportsChangelogCli(["--bogus"])).toBe(1);
  });
});

describe("evaluatePublicExportsChangelog — format drift + empty cwd", () => {
  const evaluate = (cwd: string) =>
    evaluatePublicExportsChangelog({
      cwd,
      project: diskProject(),
      mode: "check",
      baselinePath: join(cwd, BASELINE_FILE),
    });

  test("malformed baseline JSON → format drift, no throw", () => {
    const { cwd } = frameworkRepo({ version: "1.0.0" });
    writeFiles(cwd, { [BASELINE_FILE]: "{not json" });
    const result = evaluate(cwd);
    expect(result.baselineStatus).toBe("format-drift");
    expect(result.findings).toEqual([]);
  });

  test("empty cwd with no packages → findings (vacuity fail), not green", () => {
    const cwd = tempDir("public-exports-empty-", {
      [BASELINE_FILE]: JSON.stringify(frozen({})),
    });
    const result = evaluate(cwd);
    expect(result.scans).toEqual([]);
    expect(result.findings.length).toBeGreaterThan(0);
  });
});

describe("mentionsExportName", () => {
  test.each<[string, string, boolean]>([
    ["getUserById removed", "getUser", false],
    ["AUTH_COOKIE_BASE_URL renamed", "AUTH_COOKIE_BASE", false],
    ["FooBarConfig renamed", "Foo", false],
    ["removed `getUser`, use getUserById", "getUser", true],
    ["getUser", "getUser", true],
    // Regex metacharacters are matched literally.
    ["$ctx and more", "$ctx", true],
    ["xctx", "$ctx", false],
  ])("'%s' mentions %s: %p", (text, name, mentioned) => {
    expect(mentionsExportName(text, name)).toBe(mentioned);
  });
});

describe("coverage requires every dropped export to be named", () => {
  const BOTH = ["createX", "createY"];

  test("changelog: one named export of two does not cover the drop", () => {
    const entries = [{ type: "breaking", version: "1.0.0", title: "createX removed" }];
    expect(isCoveredByChangelog(entries, "1.0.0", BOTH)).toBe(false);
  });

  test("changelog: names spread over several qualifying entries cover the drop", () => {
    const entries = [
      { type: "breaking", version: "1.0.0", title: "createX removed" },
      { type: "breaking", version: "1.0.0", detail: "createY removed too" },
    ];
    expect(isCoveredByChangelog(entries, "1.0.0", BOTH)).toBe(true);
  });

  test("changelog: a substring mention (FooBarConfig) does not cover Foo", () => {
    const entries = [{ type: "breaking", version: "1.0.0", title: "FooBarConfig renamed" }];
    expect(isCoveredByChangelog(entries, "1.0.0", ["Foo"])).toBe(false);
  });

  test.each<[string, string, string[], boolean]>([
    ["getUserById does not cover a dropped getUser", "getUserById removed", ["getUser"], false],
    ["naming only some drops", "getUser removed", ["getUser", "getTenant"], false],
    ["naming the dropped export", "getUser removed", ["getUser"], true],
  ])("open changeset: %s", (_name, text, dropped, covered) => {
    const pending = new Map([["framework", [text]]]);
    expect(isCoveredByPendingChangeset(pending, "framework", dropped)).toBe(covered);
  });
});

describe("pendingFeaturesFor", () => {
  const pending = new Map([
    ["files", ["filesFeature removed"]],
    ["framework", ["getUser removed"]],
  ]);
  const featuresFor = (root: string) =>
    pendingFeaturesFor(root, "bundled-features", "./legacy-files", pending);

  test("an existing bundled feature folder only accepts its own blocks", () => {
    const root = tempDir("pending-features-");
    mkdirSync(join(root, "packages/bundled-features/src/legacy-files"), { recursive: true });
    expect(featuresFor(root)).toEqual(["legacy-files"]);
  });

  test("a removed bundled feature folder accepts the block of any feature", () => {
    expect(featuresFor(tempDir("pending-features-"))).toEqual(["files", "framework"]);
  });

  test("framework drops stay on the framework feature", () => {
    const features = pendingFeaturesFor(REAL_FRAMEWORK_ROOT, "framework", "./db", pending);
    expect(features).toEqual(["framework"]);
  });
});

describe("check mode ratchets drops against the baseline of the merge-base", () => {
  const LOGOUT_EDITED_OUT = frozen({ framework: { "./auth": ["login"] } });
  // Current code exports only `login`; the PR baseline is whatever the PR made of it.
  const prRepo = (prBaseline?: unknown) => frameworkRepo({ baseline: prBaseline });
  const check = (
    repo: ReturnType<typeof prRepo>,
    extra: { baseBaseline?: typeof BOTH_FROZEN; pendingBreakingChanges?: Map<string, string[]> },
  ) => evaluatePublicExportsChangelog({ ...repo, mode: "check", ...extra }).findings;

  test("a baseline hand-edited to omit the dropped name is still a finding", () => {
    const repo = prRepo(LOGOUT_EDITED_OUT);
    expect(check(repo, {})).toEqual([]);
    const findings = check(repo, { baseBaseline: BOTH_FROZEN });
    expect(findings.map((f) => f.names)).toEqual([["logout"]]);
  });

  test("a deleted baseline re-frozen as bootstrap is still a finding", () => {
    const repo = prRepo();
    expect(writeBaseline(repo.cwd, repo.project, repo.baselinePath)).toBe(0);
    const findings = check(repo, { baseBaseline: BOTH_FROZEN });
    expect(findings.map((f) => f.names)).toEqual([["logout"]]);
  });

  test("a drop named by an open breaking changeset passes the ratchet", () => {
    const findings = check(prRepo(LOGOUT_EDITED_OUT), {
      baseBaseline: BOTH_FROZEN,
      pendingBreakingChanges: new Map([["framework", ["logout removed"]]]),
    });
    expect(findings).toEqual([]);
  });

  test("a baseline refrozen with the drop is reported once, not twice", () => {
    expect(check(prRepo(BOTH_FROZEN), { baseBaseline: BOTH_FROZEN })).toHaveLength(1);
  });
});

describe("readBaseBaseline", () => {
  function git(cwd: string, ...args: string[]): void {
    const res = spawnSync("git", args, { cwd, encoding: "utf-8" });
    if (res.status !== 0) throw new Error(`git ${args.join(" ")}: ${res.stderr}`);
  }

  function repoWithCommit(files: Record<string, string>): string {
    const cwd = tempDir("public-exports-git-", { "README.md": "x", ...files });
    git(cwd, "init", "-q", "-b", "main");
    git(cwd, "config", "user.email", "t@example.com");
    git(cwd, "config", "user.name", "t");
    git(cwd, "config", "commit.gpgsign", "false");
    git(cwd, "add", ".");
    git(cwd, "commit", "-q", "-m", "base");
    return cwd;
  }

  test("reads the baseline committed on the base, not the working-tree copy", () => {
    const packages = { framework: { "./auth": ["login"] } };
    const cwd = repoWithCommit({ [BASELINE_FILE]: JSON.stringify(frozen(packages)) });
    writeFiles(cwd, { [BASELINE_FILE]: "{}" });
    const read = readBaseBaseline(cwd, "main");
    expect(read.kind).toBe("ok");
    expect(read.kind === "ok" ? read.baseline.packages : undefined).toEqual(packages);
  });

  test("a base without a baseline is absent (bootstrap)", () => {
    expect(readBaseBaseline(repoWithCommit({}), "main")).toEqual({ kind: "absent" });
  });

  test("an unknown ref or an option-looking ref is an error, not a silent pass", () => {
    const cwd = repoWithCommit({});
    expect(readBaseBaseline(cwd, "no-such-ref").kind).toBe("error");
    expect(readBaseBaseline(cwd, "--all").kind).toBe("error");
  });
});
