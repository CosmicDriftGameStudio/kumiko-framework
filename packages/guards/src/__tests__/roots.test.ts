import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { join } from "node:path";
import { gitEnv } from "../_lib/git-env";
import { resolvePushRepoRoot } from "../_lib/push-root";
import { findLocalRepo, frameworkPackageTsConfigPath } from "../_lib/roots";
import type { RepoManifest } from "../repo-manifest/index.ts";
import { type RepoLayout, writeRepo } from "./parent-workspace-fixture";
import { useTempDirs, writeFiles } from "./source-fixtures";

const tempDir = useTempDirs();
let ws = "";
beforeEach(() => {
  ws = tempDir("kumiko-roots-");
});

const APP: RepoManifest = { kind: "app", sourceRoots: ["src"], testGlobs: ["src/**/*.test.ts"] };
const FRAMEWORK: RepoManifest = {
  kind: "framework",
  sourceRoots: ["packages/*/src"],
  testGlobs: ["packages/*/src/**/*.test.ts"],
};

/** Writes a repo into <workspace>/<name> and returns its path. */
function repoAt(name: string, layout: RepoLayout = "flat", dirName = name): string {
  const dir = join(ws, dirName);
  writeRepo(dir, { name, layout });
  return dir;
}

/** A bare package.json, no manifest and no repo marker, plus a src/ file unless told otherwise. */
function packageAt(dir: string, extra: Record<string, string> = { "src/index.ts": "" }): string {
  writeFiles(dir, { "package.json": JSON.stringify({ name: "nested-package" }), ...extra });
  return dir;
}

/**
 * Allowlisted env only, not `...process.env`: a GIT_DIR/GIT_WORK_TREE leaked from an ambient git
 * hook overrides `cwd`/`-C` and would hijack the real repo instead of this fixture.
 * GIT_CEILING_DIRECTORIES stops repo discovery from climbing past the workspace.
 */
function git(repo: string, ...args: string[]): string {
  const identity = ["-c", "user.email=t@t.test", "-c", "user.name=t"];
  const { exitCode, stdout, stderr } = Bun.spawnSync(["git", "-C", repo, ...identity, ...args], {
    env: { ...gitEnv(), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CEILING_DIRECTORIES: ws },
  });
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`);
  return stdout.toString().trim();
}

function committedRepo(name: string, packageName = name): string {
  const repo = repoAt(packageName, "flat", name);
  git(repo, "init", "-q", "-b", "main");
  // Never commit into a repo hijacked through a leaked GIT_DIR.
  expect(git(repo, "rev-parse", "--show-toplevel")).toBe(repo);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  return repo;
}

function worktreeOf(repo: string, ...segments: string[]): string {
  const dir = join(ws, ...segments);
  git(repo, "worktree", "add", "-q", "-b", segments.join("-"), dir);
  return dir;
}

describe("findLocalRepo", () => {
  test("a repo without manifest falls back to the layout derived from src/", () => {
    const absPath = repoAt("brand-new-app");
    const expected = { kind: "app", manifestSource: "derived", name: "brand-new-app", absPath };
    expect(findLocalRepo(absPath)).toMatchObject(expected);
  });

  test("without src/ and kumiko.json it stays undefined, the layout gate still gates", () => {
    expect(findLocalRepo(packageAt(join(ws, "brand-new-app"), {}))).toBeUndefined();
  });

  // A nested package never claims to be its own repo root.
  test("a package of a manifest-less multi-package repo resolves to the repo root", () => {
    const absPath = repoAt("offlot-web");
    const expected = { kind: "library", manifestSource: "derived", name: "offlot-web", absPath };
    expect(findLocalRepo(packageAt(join(absPath, "packages/foo")))).toMatchObject(expected);
  });

  test.each([
    ["with its own bun.lock and the same kind", "kumiko-studio", APP, { "bun.lock": "{}" }],
    ["without a repo marker", "kumiko-framework", FRAMEWORK, {}],
  ])("a nested app %s defers to the outer kumiko.json", (_name, name, manifest, marker) => {
    const absPath = repoAt(name, { manifest });
    const nested = packageAt(join(absPath, "samples/apps/demo"), { "src/index.ts": "", ...marker });
    const expected = { kind: manifest.kind, manifestSource: "file", name, absPath };
    expect(findLocalRepo(nested)).toMatchObject(expected);
  });

  test("walks up to the package.json from a nested dir when there is no .git", () => {
    const absPath = repoAt("kumiko-framework", "packages", "kumiko-framework-fix");
    writeFiles(absPath, { "packages/framework/src/index.ts": "" });
    const local = findLocalRepo(join(absPath, "packages/framework/src"));
    expect(local).toMatchObject({ name: "kumiko-framework", absPath });
  });

  test("a git worktree resolves to its own path, not the canonical checkout", () => {
    const worktree = worktreeOf(committedRepo("brand-new-app"), "brand-new-app-wt");
    expect(findLocalRepo(worktree)?.absPath).toBe(worktree);
  });

  test("the nearest kumiko.json beats the git root", () => {
    git(repoAt("studio"), "init", "-q", "-b", "main");
    const absPath = repoAt("widget", { manifest: APP }, "studio/apps/widget");
    writeFiles(absPath, { "src/nested/index.ts": "" });
    const local = findLocalRepo(join(absPath, "src/nested"));
    expect(local).toMatchObject({ manifestSource: "file", absPath });
  });

  test("a kumiko.json above the git root of a manifest-less repo is ignored", () => {
    writeRepo(ws, { name: "outer", layout: { manifest: APP } });
    const repo = packageAt(join(ws, "own-repo"));
    git(repo, "init", "-q", "-b", "main");
    expect(findLocalRepo(join(repo, "src"))?.absPath).toBe(repo);
  });

  test("kind framework is reserved for kumiko-framework", () => {
    const repo = repoAt("some-app", { manifest: { ...APP, kind: "framework" } });
    expect(() => findLocalRepo(repo)).toThrow(/reserved for the kumiko-framework repo/);
  });
});

test("frameworkPackageTsConfigPath falls back to the app's own tsconfig.json, if it has one", () => {
  const clone = repoAt("brand-new-app");
  expect(frameworkPackageTsConfigPath("framework", clone)).toBeUndefined();
  writeFiles(clone, { "tsconfig.json": "{}" });
  const path = frameworkPackageTsConfigPath("framework", clone);
  expect(path).toEndWith("brand-new-app/tsconfig.json");
});

describe("resolvePushRepoRoot", () => {
  let errorSpy: Mock<typeof console.error>;
  beforeEach(() => {
    errorSpy = spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  const resolve = (scope: string | undefined, root: string) =>
    resolvePushRepoRoot({ KUMIKO_CLI_SCOPE: scope, KUMIKO_PUSH_REPO_ROOT: root });

  test.each([
    ["accepts a folder named like the scope", "kumiko-studio", "/ws/kumiko-studio", true, 0],
    ["ignores a stale root of another repo", "kumiko-studio", "/ws/solon", false, 1],
    ["ignores a root exported without a scope", undefined, "/ws/solon", false, 0],
  ])("%s", (_name, scope, root, accepted, warnings) => {
    expect(resolve(scope, root)).toBe(accepted ? root : undefined);
    expect(errorSpy).toHaveBeenCalledTimes(warnings);
  });

  test("judges a worktree by its canonical checkout name, not its folder name", () => {
    const canonical = committedRepo("kumiko-studio", "studio-package");
    const worktree = worktreeOf(canonical, "parked", "unrelated-name");
    const lookalike = worktreeOf(canonical, "parked", "solon");
    expect(resolve("kumiko-studio", worktree)).toBe(worktree);
    expect(resolve("solon", worktree)).toBeUndefined();
    expect(resolve("solon", lookalike)).toBeUndefined();
  });
});
