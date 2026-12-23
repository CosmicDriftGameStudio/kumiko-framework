import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { gitEnv } from "../_lib/git-env";
import { findLocalRepo, frameworkPackageTsConfigPath } from "../_lib/roots";
import type { RepoManifest } from "../repo-manifest/index.ts";
import { writeRepo } from "./parent-workspace-fixture";
import { useTempDirs, writeFiles } from "./source-fixtures";

const tempDir = useTempDirs();
const workspace = () => tempDir("kumiko-roots-");

const APP: RepoManifest = { kind: "app", sourceRoots: ["src"], testGlobs: ["src/**/*.test.ts"] };
const FRAMEWORK: RepoManifest = {
  kind: "framework",
  sourceRoots: ["packages/*/src"],
  testGlobs: ["packages/*/src/**/*.test.ts"],
};

/** Writes a repo into <parent>/<dirName> and returns its path. */
function repoIn(
  parent: string,
  name: string,
  layout: Parameters<typeof writeRepo>[1]["layout"] = "flat",
  dirName = name,
): string {
  const dir = join(parent, dirName);
  writeRepo(dir, { name, layout });
  return dir;
}

/** Bare package.json only — no manifest, no repo marker. Used to test the negative/gate paths. */
function writePkg(dir: string, name: string): void {
  writeFiles(dir, { "package.json": JSON.stringify({ name }) });
}

/** Creates <dir>/<segments> and returns it. */
function subDir(dir: string, ...segments: string[]): string {
  const path = join(dir, ...segments);
  mkdirSync(path, { recursive: true });
  return path;
}

/**
 * git bound to `repo`. Allowlisted env only, not `...process.env` — a leaked GIT_DIR/GIT_WORK_TREE
 * from an ambient git hook survives into spawned git subprocesses and overrides `cwd`/`-C`,
 * hijacking the real repo instead of this fixture. GIT_CEILING_DIRECTORIES stops repo discovery
 * from climbing past the workspace root even if init misbehaves.
 */
function gitIn(repo: string, ceiling: string) {
  const env: Record<string, string> = {
    ...gitEnv(),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CEILING_DIRECTORIES: ceiling,
  };
  return (...args: string[]) => Bun.spawnSync(["git", "-C", repo, ...args], { env });
}

describe("findLocalRepo — derived 'app' layout counts only as a fallback", () => {
  test("an unregistered repo with a flat src/ layout resolves via the derived app fallback", () => {
    const clone = repoIn(workspace(), "brand-new-app");

    const local = findLocalRepo(clone);

    expect(local?.kind).toBe("app");
    expect(local?.manifestSource).toBe("derived");
    expect(local?.name).toBe("brand-new-app");
    expect(local?.absPath).toBe(clone);
  });

  test("unregistered multi-package repo: packages/foo/src resolves to repo root, not the package", () => {
    const repo = repoIn(workspace(), "offlot-web");
    const nested = join(repo, "packages", "foo");
    writePkg(nested, "@offlot/foo");
    subDir(nested, "src");

    const local = findLocalRepo(nested);

    expect(local?.absPath).toBe(repo);
    expect(local?.name).toBe("offlot-web");
    // packages/foo/src derives layout "library" (preferred over a flat src/) — what matters here
    // is that the nested package never claims to be its own repo root.
    expect(local?.manifestSource).toBe("derived");
    expect(local?.kind).toBe("library");
  });

  test("an unregistered repo without a src/ dir or kumiko.json stays undefined — the layout gate still gates", () => {
    const clone = join(workspace(), "brand-new-app");
    writePkg(clone, "brand-new-app");

    expect(findLocalRepo(clone)).toBeUndefined();
  });

  test("a nested derived-app package defers to an outer repo with an explicit kumiko.json, even when both are kind 'app'", () => {
    const repo = repoIn(workspace(), "kumiko-studio", { manifest: APP });
    const nested = join(repo, "packages", "widget-demo");
    writePkg(nested, "widget-demo");
    writeFiles(nested, { "bun.lock": "{}" });
    subDir(nested, "src");

    const local = findLocalRepo(nested);

    expect(local?.absPath).toBe(repo);
    expect(local?.manifestSource).toBe("file");
  });

  test("an unregistered nested package inside a repo with its own kumiko.json does not shadow the repo's manifest", () => {
    const repo = repoIn(workspace(), "kumiko-framework", { manifest: FRAMEWORK });
    const nestedApp = join(repo, "samples", "apps", "cap-billing-demo");
    writePkg(nestedApp, "cap-billing-demo");
    subDir(nestedApp, "src");

    const local = findLocalRepo(nestedApp);

    expect(local?.kind).toBe("framework");
    expect(local?.name).toBe("kumiko-framework");
    expect(local?.absPath).toBe(repo);
  });

  test("findLocalRepo resolves the repo from a nested dir with no .git (package.json-walk fallback)", () => {
    const worktree = repoIn(workspace(), "kumiko-framework", "packages", "kumiko-framework-fix");
    const nested = subDir(worktree, "packages", "framework", "src");

    expect(findLocalRepo(nested)?.absPath).toBe(worktree);
    expect(findLocalRepo(nested)?.name).toBe("kumiko-framework");
  });
});

describe("frameworkPackageTsConfigPath — standalone unregistered app repo does not crash", () => {
  test("falls back to the local repo's own tsconfig.json instead of throwing when no packages/<pkg>/tsconfig.json exists", () => {
    const clone = repoIn(workspace(), "brand-new-app");
    writeFiles(clone, { "tsconfig.json": "{}" });

    const tsConfigPath = frameworkPackageTsConfigPath("framework", clone);

    expect(tsConfigPath?.endsWith("brand-new-app/tsconfig.json")).toBe(true);
  });

  test("returns undefined when the unregistered repo has no local tsconfig.json to fall back to", () => {
    const clone = repoIn(workspace(), "brand-new-app");

    expect(frameworkPackageTsConfigPath("framework", clone)).toBeUndefined();
  });
});

describe("resolveRepoRoots — real git worktree integration", () => {
  test("a git worktree resolves to its own path via findLocalRepo, not the canonical checkout", () => {
    const ws = workspace();
    const canonical = repoIn(ws, "brand-new-app");
    const git = gitIn(canonical, ws);
    expect(git("init", "-q", "-b", "main").success).toBe(true);
    git("config", "user.email", "t@e.com");
    git("config", "user.name", "t");
    // Hard guardrail: refuse to commit unless git actually resolved the
    // fixture, not a repo hijacked via a leaked GIT_DIR/GIT_WORK_TREE.
    const toplevel = git("rev-parse", "--show-toplevel").stdout.toString().trim();
    expect(realpathSync(toplevel)).toBe(realpathSync(canonical));
    expect(git("add", "-A").success).toBe(true);
    expect(git("commit", "-q", "-m", "init").success).toBe(true);
    const wt = join(ws, "brand-new-app-wt");
    expect(git("worktree", "add", "-q", "-b", "feature", wt).success).toBe(true);
    expect(findLocalRepo(wt)?.absPath).toBe(wt);
  });
});

describe("findLocalRepo — the nearest kumiko.json beats the git root", () => {
  test("an app with its own kumiko.json inside a larger git checkout resolves to the app", () => {
    const ws = workspace();
    const outer = repoIn(ws, "studio");
    expect(gitIn(outer, ws)("init", "-q", "-b", "main").success).toBe(true);
    const inner = repoIn(join(outer, "apps"), "widget", { manifest: APP });
    const deep = subDir(inner, "src", "nested");

    const local = findLocalRepo(deep);

    expect(local?.absPath).toBe(inner);
    expect(local?.manifestSource).toBe("file");
  });
});

describe("findLocalRepo — kind 'framework' is reserved for kumiko-framework", () => {
  test("a foreign repo declaring kind framework fails root resolution", () => {
    const repo = repoIn(workspace(), "some-app", {
      manifest: { ...APP, kind: "framework" },
    });

    expect(() => findLocalRepo(repo)).toThrow(/reserved for the kumiko-framework repo/);
  });
});

describe("findLocalRepo — the manifest walk stops at the git root", () => {
  test("a kumiko.json above the git root of a manifest-less repo is ignored", () => {
    const ws = workspace();
    writeRepo(ws, { name: "outer", layout: { manifest: APP } });
    const repo = join(ws, "own-repo");
    writePkg(repo, "own-repo");
    expect(gitIn(repo, ws)("init", "-q", "-b", "main").success).toBe(true);

    expect(findLocalRepo(subDir(repo, "src"))?.absPath).toBe(repo);
  });
});
