import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  loadRepoManifest,
  REPO_MANIFEST_FILE,
  type RepoManifest,
  RepoManifestError,
} from "../index";

function writeManifest(root: string, manifest: unknown): void {
  writeFileSync(join(root, REPO_MANIFEST_FILE), JSON.stringify(manifest), "utf8");
}

function writeRaw(root: string, raw: string): void {
  writeFileSync(join(root, REPO_MANIFEST_FILE), raw, "utf8");
}

function expectErrorIncludes(root: string, ...fragments: string[]): void {
  try {
    loadRepoManifest(root);
  } catch (error) {
    if (!(error instanceof RepoManifestError)) throw error;
    for (const fragment of fragments) {
      expect(error.message).toContain(fragment);
    }
    return;
  }
  throw new Error("expected loadRepoManifest to throw a RepoManifestError");
}

const VALID_MANIFEST: RepoManifest = {
  kind: "library",
  sourceRoots: ["packages/*/src"],
  testGlobs: ["packages/*/src/**/*.{test,integration}.{ts,tsx}"],
  uiRoots: ["packages/*/src/**/web"],
  excludes: ["**/node_modules/**"],
};

const testGlobs = ["src/**/*.test.ts"];

function appManifest(overrides: Record<string, unknown> = {}) {
  return { kind: "app", sourceRoots: ["src"], testGlobs, ...overrides };
}

function libraryManifest(sourceRoots = "packages/*/src") {
  return {
    kind: "library",
    sourceRoots: [sourceRoots],
    testGlobs: [`${sourceRoots}/**/*.test.ts`],
  };
}

describe("loadRepoManifest", () => {
  let root: string;
  const outsideDirs: string[] = [];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kumiko-repo-manifest-"));
  });
  afterEach(() => {
    for (const dir of [root, ...outsideDirs.splice(0)]) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function outsideDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "kumiko-repo-manifest-outside-"));
    outsideDirs.push(dir);
    return dir;
  }

  function mkdirs(...path: string[]): void {
    mkdirSync(join(root, ...path), { recursive: true });
  }

  function load() {
    const warnings: string[] = [];
    const result = loadRepoManifest(root, { warn: (message) => warnings.push(message) });
    return { result, warnings };
  }

  test("loads a valid manifest file", () => {
    writeManifest(root, VALID_MANIFEST);
    const { result, warnings } = load();
    expect(result.source).toBe("file");
    expect(result.manifest).toEqual(VALID_MANIFEST);
    expect(result.manifestPath).toBe(join(root, REPO_MANIFEST_FILE));
    expect(warnings).toHaveLength(0);
  });

  test("missing sourceRoots is rejected", () => {
    writeManifest(root, { kind: "app", testGlobs });
    expectErrorIncludes(root, join(root, REPO_MANIFEST_FILE), "sourceRoots");
  });

  test.each<[string, unknown, string]>([
    ["missing kind", { sourceRoots: ["src"], testGlobs }, "kind"],
    ["invalid kind", appManifest({ kind: "enterprise" }), "kind"],
    ["empty sourceRoots array", appManifest({ sourceRoots: [] }), "sourceRoots"],
    ["unknown field (strict)", appManifest({ sourceRoot: ["src"] }), "sourceRoot"],
    ["traversal in uiRoots", appManifest({ uiRoots: ["../outside"] }), "must not traverse"],
    ["traversal in excludes", appManifest({ excludes: ["packages/../../x"] }), "must not traverse"],
    ["leading ! in excludes", appManifest({ excludes: ["!src/keep"] }), "must not start with"],
  ])("rejects %s", (_name, manifest, fragment) => {
    writeManifest(root, manifest);
    expectErrorIncludes(root, fragment);
  });

  test.each<[string, string]>([
    ["/etc", "must be relative"],
    ["C:/x", "must be relative"],
    ["src\\a", "backslashes"],
    ["../other/src", "must not traverse"],
    ["packages/../../x", "must not traverse"],
  ])("rejects unsafe sourceRoots pattern %s", (unsafe, fragment) => {
    writeManifest(root, appManifest({ sourceRoots: [unsafe] }));
    expectErrorIncludes(root, fragment);
  });

  test("a non-object root is reported as <root>, not an empty path", () => {
    writeRaw(root, "[]");
    expectErrorIncludes(root, "invalid repo manifest — <root>:");
  });

  test("rejects a sourceRoots pattern that symlinks outside the repo root", () => {
    const outside = outsideDir();
    mkdirSync(join(outside, "src"));
    symlinkSync(join(outside, "src"), join(root, "linked"));
    writeManifest(root, appManifest({ sourceRoots: ["linked/src"] }));
    expectErrorIncludes(root, "resolves outside the repo root");
  });

  test("rejects a wildcard segment that matches a symlink outside the repo root", () => {
    mkdirs("packages", "good", "src");
    symlinkSync(outsideDir(), join(root, "packages", "evil"));
    writeManifest(root, libraryManifest());
    expectErrorIncludes(root, "packages/*/src", "resolves outside the repo root");
  });

  test("rejects a symlink below a wildcard segment that escapes the repo root", () => {
    mkdirs("packages", "a");
    symlinkSync(outsideDir(), join(root, "packages", "a", "src"));
    writeManifest(root, libraryManifest());
    expectErrorIncludes(root, "resolves outside the repo root");
  });

  test("ignores an escaping symlink that no wildcard segment matches", () => {
    mkdirs("packages", "pkg-a", "src");
    symlinkSync(outsideDir(), join(root, "packages", "other"));
    writeManifest(root, libraryManifest("packages/pkg-*/src"));
    expect(loadRepoManifest(root).source).toBe("file");
  });

  test("accepts a wildcard pattern whose static prefix segment is a file", () => {
    writeFileSync(join(root, "packages"), "not a directory", "utf8");
    writeManifest(root, libraryManifest());
    expect(loadRepoManifest(root).source).toBe("file");
  });

  test("accepts wildcard patterns over a real packages tree", () => {
    mkdirs("packages", "a", "src");
    mkdirs("packages", "b", "src");
    writeManifest(root, libraryManifest());
    expect(loadRepoManifest(root).source).toBe("file");
  });

  test("rejects a kumiko.json that is a symlink to a file outside the repo root", () => {
    const outsideManifest = join(outsideDir(), "external.json");
    writeFileSync(outsideManifest, JSON.stringify(VALID_MANIFEST), "utf8");
    symlinkSync(outsideManifest, join(root, REPO_MANIFEST_FILE));
    expectErrorIncludes(root, "resolves outside the repo root");
  });

  test("accepts a symlink that stays inside the repo root", () => {
    mkdirs("actual", "src");
    symlinkSync(join(root, "actual"), join(root, "linked-in"));
    writeManifest(root, appManifest({ sourceRoots: ["linked-in/src"] }));
    expect(loadRepoManifest(root).source).toBe("file");
  });

  test("derives a library layout from packages/*/src", () => {
    mkdirs("packages", "a", "src");
    const { result, warnings } = load();
    expect(result.source).toBe("derived");
    expect(result.manifest.kind).toBe("library");
    expect(result.manifest.sourceRoots).toEqual(["packages/*/src"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(REPO_MANIFEST_FILE);
  });

  test("derives an app layout from src/", () => {
    mkdirs("src");
    const { result, warnings } = load();
    expect(result.source).toBe("derived");
    expect(result.manifest.kind).toBe("app");
    expect(result.manifest.sourceRoots).toEqual(["src"]);
    expect(warnings).toHaveLength(1);
  });

  test("throws when neither a manifest nor a derivable layout exists", () => {
    expectErrorIncludes(root, "not found and no");
  });

  test("broken JSON is rejected with the manifest path in the message", () => {
    writeRaw(root, "{ not json");
    expectErrorIncludes(root, join(root, REPO_MANIFEST_FILE));
  });

  test("a non-existent root is rejected", () => {
    expectErrorIncludes(join(root, "does-not-exist"), "does not exist");
  });

  test("loads this repo's own kumiko.json", () => {
    const repoRoot = resolve(import.meta.dir, "../../../../..");
    let warned = false;
    const result = loadRepoManifest(repoRoot, { warn: () => (warned = true) });
    expect(result.source).toBe("file");
    expect(result.manifest.kind).toBe("framework");
    expect(warned).toBe(false);
  });
});
