import { describe, expect, test } from "bun:test";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import {
  collectInstalledPackages,
  installationRoots,
  normalizeLicense,
  workspaceMemberDirs,
} from "../_lib/installed-packages";
import { useTempDirs } from "./source-fixtures";

const tempDir = useTempDirs();
const manifest = (name: string, workspaces?: unknown) => JSON.stringify({ name, workspaces });
const installed = (...paths: string[]) =>
  Object.fromEntries(
    paths.map((path) => {
      const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
      return [`${path}/package.json`, JSON.stringify({ name, version: "1.0.0", license: "MIT" })];
    }),
  );
const names = (repoRoot: string) => collectInstalledPackages(repoRoot).map((entry) => entry.name);

describe("collectInstalledPackages", () => {
  // Rows: name, repo folder below the temp dir, files, package names found from that folder.
  test.each<[name: string, repo: string, files: Record<string, string>, found: string[]]>([
    [
      "standalone layout: node_modules in the repo root",
      "",
      {
        "package.json": manifest("repo"),
        ...installed("node_modules/left-pad", "node_modules/@scope/thing"),
      },
      ["@scope/thing", "left-pad"],
    ],
    [
      "parent layout: node_modules only in an ancestor of the worktree",
      "repo/.wt/feature",
      {
        "repo/.wt/feature/package.json": manifest("repo"),
        ...installed("node_modules/hoisted-dep"),
      },
      ["hoisted-dep"],
    ],
    [
      "workspace members' node_modules are read, undeclared siblings' are not",
      "",
      {
        "package.json": manifest("repo", ["packages/*"]),
        "packages/a/package.json": manifest("a"),
        ...installed("packages/a/node_modules/member-dep", "other/b/node_modules/foreign-dep"),
      },
      ["member-dep"],
    ],
    [
      "first-party and private packages are not third-party licences",
      "",
      {
        "package.json": manifest("repo"),
        "node_modules/internal-app/package.json":
          '{ "name": "internal-app", "version": "1.0.0", "license": "MIT", "private": true }',
        ...installed("node_modules/@cosmicdrift/kumiko-framework", "node_modules/third-party"),
      },
      ["third-party"],
    ],
    // The temp dir's own ancestors (/tmp, /) hold no node_modules.
    [
      "no node_modules anywhere yields an empty list (callers must fail loudly)",
      "",
      { "package.json": manifest("repo") },
      [],
    ],
    [
      "the same name@version found twice is reported once",
      "repo",
      {
        "package.json": manifest("parent", ["repo"]),
        "repo/package.json": manifest("repo"),
        ...installed("node_modules/dup", "repo/node_modules/dup"),
      },
      ["dup"],
    ],
    [
      "a parent that does not list the repo is not read when the repo has its own install",
      "repo",
      {
        "package.json": manifest("parent", ["other"]),
        "repo/package.json": manifest("repo"),
        ...installed("node_modules/foreign", "repo/node_modules/own"),
      },
      ["own"],
    ],
    [
      "a parent workspace that includes the repo by pattern is read",
      "apps/repo",
      {
        "package.json": manifest("parent", ["apps/*"]),
        "apps/repo/package.json": manifest("repo"),
        ...installed("node_modules/hoisted", "apps/repo/node_modules/own"),
      },
      ["hoisted", "own"],
    ],
    [
      "a repo without node_modules falls back to the nearest ancestor install only",
      "parent/repo",
      {
        "parent/repo/package.json": manifest("repo"),
        ...installed("parent/node_modules/near", "node_modules/far"),
      },
      ["near"],
    ],
    [
      "a hoisting parent with node_modules stops the fallback: installs further up are not read",
      "parent/repo",
      {
        "parent/package.json": manifest("parent", ["repo"]),
        "parent/repo/package.json": manifest("repo"),
        ...installed("parent/node_modules/hoisted", "node_modules/stray-pkg"),
      },
      ["hoisted"],
    ],
    [
      "packages in Bun's isolated store under node_modules/.bun are found",
      "",
      {
        "package.json": manifest("repo"),
        "node_modules/.cache/x/data": "",
        ...installed("node_modules/.bun/foo@1.0.0/node_modules/foo"),
      },
      ["foo"],
    ],
  ])("%s", (_name, repo, files, found) => {
    expect(names(join(tempDir("installed-packages-", files), repo))).toEqual(found);
  });
});

describe("installationRoots", () => {
  const HOISTED = {
    "package.json": manifest("parent", ["repo"]),
    "repo/package.json": manifest("repo"),
    ...installed("node_modules/hoisted", "repo/node_modules/own"),
  };

  test("the hoisting parent is found directly, through a trailing slash and a symlink", () => {
    const parent = tempDir("installed-packages-", HOISTED);
    const repo = join(parent, "repo");
    const link = join(tempDir("installed-packages-"), "link");
    symlinkSync(repo, link);
    const paths = [repo, `${repo}/`, link];
    expect(paths.map((path) => installationRoots(path))).toEqual(paths.map(() => [repo, parent]));
    expect(paths.map(names)).toEqual(paths.map(() => ["hoisted", "own"]));
  });

  test("a worktree without node_modules also reads the parent that hoists its main repo", () => {
    const parent = tempDir("installed-packages-", {
      ...HOISTED,
      "repo/.wt/x/package.json": manifest("repo"),
    });
    const repo = join(parent, "repo");
    const worktree = join(repo, ".wt/x");
    expect(installationRoots(worktree)).toEqual([worktree, repo, parent]);
    expect(names(worktree)).toEqual(["hoisted", "own"]);
  });

  test("a parent workspace that excludes the repo with a negated pattern is not read", () => {
    const files = { ...HOISTED, "package.json": manifest("parent", ["*", "!repo"]) };
    const repo = join(tempDir("installed-packages-", files), "repo");
    expect(installationRoots(repo)).toEqual([repo]);
    expect(names(repo)).toEqual(["own"]);
  });
});

test.each<[name: string, workspaces: unknown]>([
  ["the object form", { packages: ["apps/w*"] }],
  ["a negated pattern", ["apps/*", "!apps/skip"]],
])("workspaces: %s is resolved", (_name, workspaces) => {
  const repo = tempDir("installed-packages-", {
    "package.json": manifest("repo", workspaces),
    "apps/web/package.json": manifest("web"),
    "apps/skip/package.json": manifest("skip"),
  });
  expect(workspaceMemberDirs(repo)).toEqual([join(repo, "apps/web")]);
});

test.each<[raw: unknown, license: string | null]>([
  [" MIT ", "MIT"],
  [{ type: "ISC" }, "ISC"],
  [[{ type: "MIT" }, "Apache-2.0"], "(MIT OR Apache-2.0)"],
  [[{ type: "MIT" }], "MIT"],
  [undefined, null],
  ["", null],
])("normalizeLicense(%j) is %p", (raw, license) => {
  expect(normalizeLicense(raw)).toBe(license);
});
