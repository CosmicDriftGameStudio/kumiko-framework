import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  collectInstalledPackages,
  installationRoots,
  normalizeLicense,
  workspaceMemberDirs,
} from "../_lib/installed-packages";

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "installed-packages-"));
  tempDirs.push(realpathSync(dir));
  return realpathSync(dir);
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function writeJson(file: string, value: unknown): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(value), "utf-8");
}

function install(nodeModulesParent: string, name: string, pkg: Record<string, unknown> = {}): void {
  writeJson(join(nodeModulesParent, "node_modules", name, "package.json"), {
    name,
    version: "1.0.0",
    license: "MIT",
    ...pkg,
  });
}

function names(repoRoot: string): string[] {
  return collectInstalledPackages(repoRoot).map((p) => p.name);
}

describe("collectInstalledPackages", () => {
  test("standalone layout: node_modules in the repo root", () => {
    const repo = tempDir();
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(repo, "left-pad");
    install(repo, "@scope/thing");
    expect(names(repo)).toEqual(["@scope/thing", "left-pad"]);
  });

  test("parent layout: node_modules exist only in an ancestor of the repo (worktree under .wt)", () => {
    const parent = tempDir();
    const repo = join(parent, "repo", ".wt", "feature");
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(parent, "hoisted-dep");
    expect(names(repo)).toEqual(["hoisted-dep"]);
  });

  test("workspace members' node_modules are read, undeclared siblings' are not", () => {
    const repo = tempDir();
    writeJson(join(repo, "package.json"), { name: "repo", workspaces: ["packages/*"] });
    writeJson(join(repo, "packages", "a", "package.json"), { name: "a", version: "0.0.0" });
    install(join(repo, "packages", "a"), "member-dep");
    install(join(repo, "other", "b"), "foreign-dep");
    expect(names(repo)).toEqual(["member-dep"]);
  });

  test("workspaces in the object form are resolved", () => {
    const repo = tempDir();
    writeJson(join(repo, "package.json"), { name: "repo", workspaces: { packages: ["apps/*"] } });
    writeJson(join(repo, "apps", "web", "package.json"), { name: "web", version: "0.0.0" });
    expect(workspaceMemberDirs(repo)).toEqual([join(repo, "apps", "web")]);
  });

  test("negated workspace patterns remove their matches", () => {
    const repo = tempDir();
    writeJson(join(repo, "package.json"), { name: "repo", workspaces: ["apps/*", "!apps/skip"] });
    writeJson(join(repo, "apps", "web", "package.json"), { name: "web", version: "0.0.0" });
    writeJson(join(repo, "apps", "skip", "package.json"), { name: "skip", version: "0.0.0" });
    expect(workspaceMemberDirs(repo)).toEqual([join(repo, "apps", "web")]);
  });

  test("first-party and private packages are not third-party licences", () => {
    const repo = tempDir();
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(repo, "@cosmicdrift/kumiko-framework");
    install(repo, "internal-app", { private: true });
    install(repo, "third-party");
    expect(names(repo)).toEqual(["third-party"]);
  });

  test("no node_modules anywhere yields an empty list (callers must fail loudly)", () => {
    const repo = tempDir();
    writeJson(join(repo, "package.json"), { name: "repo" });
    // The temp dir's own ancestors (/tmp, /) hold no node_modules.
    expect(collectInstalledPackages(repo)).toEqual([]);
  });

  test("the same name@version found twice is reported once", () => {
    const parent = tempDir();
    const repo = join(parent, "repo");
    writeJson(join(parent, "package.json"), { name: "parent", workspaces: ["repo"] });
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(parent, "dup");
    install(repo, "dup");
    expect(names(repo)).toEqual(["dup"]);
  });
});

describe("scope of the scan", () => {
  test("a parent that does not list the repo as a workspace member is not read when the repo has its own install", () => {
    const parent = tempDir();
    const repo = join(parent, "repo");
    writeJson(join(parent, "package.json"), { name: "parent", workspaces: ["other"] });
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(parent, "foreign");
    install(repo, "own");
    expect(names(repo)).toEqual(["own"]);
  });

  test("a parent workspace that includes the repo is read", () => {
    const parent = tempDir();
    const repo = join(parent, "apps", "repo");
    writeJson(join(parent, "package.json"), { name: "parent", workspaces: ["apps/*"] });
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(parent, "hoisted");
    install(repo, "own");
    expect(names(repo)).toEqual(["hoisted", "own"]);
  });

  test("a repo without node_modules falls back to the nearest ancestor install only", () => {
    const grand = tempDir();
    const parent = join(grand, "parent");
    const repo = join(parent, "repo");
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(parent, "near");
    install(grand, "far");
    expect(names(repo)).toEqual(["near"]);
  });

  test("a worktree without node_modules also reads the parent workspace that hoists the repo it fell back to", () => {
    const parent = tempDir();
    const repo = join(parent, "repo");
    const worktree = join(repo, ".wt", "x");
    writeJson(join(parent, "package.json"), { name: "parent", workspaces: ["repo"] });
    writeJson(join(repo, "package.json"), { name: "repo" });
    writeJson(join(worktree, "package.json"), { name: "repo" });
    install(parent, "hoisted-gpl");
    install(repo, "nested");
    expect(names(repo)).toEqual(["hoisted-gpl", "nested"]);
    expect(names(worktree)).toEqual(["hoisted-gpl", "nested"]);
    expect(installationRoots(worktree)).toEqual([realpathSync(worktree), repo, parent]);
  });

  test("a parent workspace that excludes the repo with a negated pattern is not read", () => {
    const parent = tempDir();
    const repo = join(parent, "repo");
    writeJson(join(parent, "package.json"), { name: "parent", workspaces: ["*", "!repo"] });
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(parent, "foreign");
    install(repo, "own");
    expect(names(repo)).toEqual(["own"]);
    expect(installationRoots(repo)).toEqual([repo]);
  });

  test("a hoisting parent with node_modules stops the fallback: stray installs further up are not read", () => {
    const grand = tempDir();
    const parent = join(grand, "parent");
    const repo = join(parent, "repo");
    writeJson(join(parent, "package.json"), { name: "parent", workspaces: ["repo"] });
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(parent, "hoisted");
    install(grand, "stray-pkg");
    expect(names(repo)).toEqual(["hoisted"]);
  });

  test("the hoisting parent is found through a trailing slash and a symlinked repo path", () => {
    const parent = tempDir();
    const repo = join(parent, "repo");
    writeJson(join(parent, "package.json"), { name: "parent", workspaces: ["repo"] });
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(repo, "own");
    install(parent, "hoisted");
    const link = join(tempDir(), "link");
    symlinkSync(repo, link);
    expect(names(`${repo}/`)).toEqual(["hoisted", "own"]);
    expect(names(link)).toEqual(["hoisted", "own"]);
    expect(installationRoots(link)).toEqual([realpathSync(repo), realpathSync(parent)]);
    expect(installationRoots(`${repo}/`)).toEqual([realpathSync(repo), realpathSync(parent)]);
  });

  test("packages in Bun's isolated store under node_modules/.bun are found", () => {
    const repo = tempDir();
    writeJson(join(repo, "package.json"), { name: "repo" });
    writeJson(
      join(repo, "node_modules", ".bun", "foo@1.0.0", "node_modules", "foo", "package.json"),
      {
        name: "foo",
        version: "1.0.0",
        license: "MIT",
      },
    );
    mkdirSync(join(repo, "node_modules", ".cache", "x"), { recursive: true });
    expect(names(repo)).toEqual(["foo"]);
  });
});

describe("installationRoots", () => {
  test("lists the repo root and a hoisting parent workspace", () => {
    const parent = tempDir();
    const repo = join(parent, "repo");
    writeJson(join(parent, "package.json"), { name: "parent", workspaces: ["repo"] });
    writeJson(join(repo, "package.json"), { name: "repo" });
    install(repo, "own");
    install(parent, "x");
    expect(installationRoots(repo)).toEqual([repo, parent]);
  });
});

describe("normalizeLicense", () => {
  test("string, {type}, legacy array and missing", () => {
    expect(normalizeLicense(" MIT ")).toBe("MIT");
    expect(normalizeLicense({ type: "ISC" })).toBe("ISC");
    expect(normalizeLicense([{ type: "MIT" }, "Apache-2.0"])).toBe("(MIT OR Apache-2.0)");
    expect(normalizeLicense([{ type: "MIT" }])).toBe("MIT");
    expect(normalizeLicense(undefined)).toBeNull();
    expect(normalizeLicense("")).toBeNull();
  });
});
