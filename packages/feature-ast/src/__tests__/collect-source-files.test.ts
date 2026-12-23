import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  collectSourceFiles,
  envWithoutGitRepositoryOverrides,
} from "../scripts/codemod/collect-source-files.ts";

const isTsFile = (name: string): boolean => /\.tsx?$/.test(name);
const TS = "export {};\n";

function withTree(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "collect-source-files-"));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function write(root: string, files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
}

function runGit(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync({
    cmd: ["git", ...args],
    cwd,
    env: envWithoutGitRepositoryOverrides(),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  return result.stdout.toString().trim();
}

const collect = (dir: string) => collectSourceFiles([dir], { isMigratableFile: isTsFile }).sort();

describe("collectSourceFiles", () => {
  it("terminates on a symlink cycle and skips build/vendor directories", () => {
    withTree((root) => {
      write(root, { "src/a.ts": TS, "dist/b.ts": TS, "node_modules/c.ts": TS });
      symlinkSync(root, join(root, "src", "loop"));
      expect(collect(root)).toEqual([join(root, "src", "a.ts")]);
    });
  });

  it("leaves out files the repository's .gitignore excludes", () => {
    withTree((root) => {
      runGit(root, "init", "-q");
      write(root, {
        ".gitignore": "generated/\n*.local.ts\n",
        "generated/client.ts": TS,
        "src/scratch.local.ts": TS,
        "src/a.ts": TS,
      });
      expect(collect(root)).toEqual([join(root, "src", "a.ts")]);
      expect(collect(join(root, "src"))).toEqual([join(root, "src", "a.ts")]);
    });
  });

  it("keeps filtering when one path in a submodule makes the batch check fail", () => {
    withTree((root) => {
      const sub = join(root, "sub");
      write(sub, { ".gitignore": "gen/\n", "gen/g.ts": TS, "s.ts": TS });
      runGit(sub, "init", "-q");
      runGit(sub, "add", "-A");
      runGit(sub, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "i");
      const head = runGit(sub, "rev-parse", "HEAD");
      runGit(root, "init", "-q");
      runGit(root, "update-index", "--add", "--cacheinfo", `160000,${head},sub`);
      write(root, { ".gitignore": "*.local.ts\n", "scratch.local.ts": TS, "a.ts": TS });
      expect(collect(root)).toEqual([join(root, "a.ts"), join(root, "sub", "s.ts")]);
    });
  });

  it("collects unfiltered files when git is not installed", () => {
    withTree((root) => {
      const emptyBin = join(root, "empty-bin");
      mkdirSync(emptyBin);
      runGit(root, "init", "-q");
      write(root, { ".gitignore": "generated/\n", "generated/client.ts": TS, "a.ts": TS });
      const originalPath = process.env["PATH"];
      process.env["PATH"] = emptyBin;
      try {
        expect(Bun.which("git", { PATH: emptyBin })).toBeNull();
        expect(collect(root)).toEqual([join(root, "a.ts"), join(root, "generated", "client.ts")]);
      } finally {
        process.env["PATH"] = originalPath;
      }
    });
  });

  it("honours extra skipped directory names", () => {
    withTree((root) => {
      write(root, { "__tests__/t.ts": TS, "keep.ts": TS });
      const options = { isMigratableFile: isTsFile, extraSkippedDirNames: ["__tests__"] };
      expect(collectSourceFiles([root], options)).toEqual([join(root, "keep.ts")]);
    });
  });
});
