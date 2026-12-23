import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  accessSync,
  chmodSync,
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createExecutablePool } from "./executable-pool";
import { useTempDirs } from "./source-fixtures";

// These tests exercise the checked-in hook file directly (not a copy) — a
// missing executable bit on it fails here the same way it would as a hook.
const HOOK_PATH = join(import.meta.dir, "..", "..", "hooks", "pre-push");
// The framework repo's own active hook: same shim plus a preference for the
// checked-out in-repo hook, so it is intentionally not a byte copy of HOOK_PATH.
const REPO_HUSKY_HOOK_PATH = join(import.meta.dir, "..", "..", "..", "..", ".husky", "pre-push");

const {
  GIT_DIR,
  GIT_WORK_TREE,
  GIT_INDEX_FILE,
  GIT_PREFIX,
  GIT_COMMON_DIR,
  GIT_OBJECT_DIRECTORY,
  GIT_ALTERNATE_OBJECT_DIRECTORIES,
  GIT_CONFIG,
  GIT_CONFIG_GLOBAL,
  PRE_PUSH_SKIP,
  ...INHERITED_ENV
} = process.env;

function fixtureEnv(ceilingDir: string): Record<string, string | undefined> {
  return {
    ...INHERITED_ENV,
    GIT_CEILING_DIRECTORIES: ceilingDir,
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
}

function runGit(args: string[], cwd: string, ceilingDir: string): void {
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    env: fixtureEnv(ceilingDir),
  });
  if (!result.success) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr.toString()}`);
  }
}

let fixtureRoot = "";
let templateRepoDir = "";
let writeExecutable: (path: string, content: string) => void = () => {
  throw new Error("fixtures not initialised");
};

beforeAll(() => {
  fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), "kumiko-pre-push-shim-fixtures-")));
  writeExecutable = createExecutablePool(join(fixtureRoot, "executables"));
  templateRepoDir = join(fixtureRoot, "template-repo");
  mkdirSync(templateRepoDir);
  runGit(["init", "-q", "."], templateRepoDir, fixtureRoot);
  // git commit may start a detached auto-maintenance that writes objects/maintenance.lock
  // while cpSync walks the template, so the copy races a vanishing file.
  runGit(
    [
      "-c",
      "maintenance.auto=false",
      "-c",
      "gc.auto=0",
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=test",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "init",
    ],
    templateRepoDir,
    fixtureRoot,
  );
});

afterAll(() => {
  rmSync(fixtureRoot, { recursive: true, force: true });
});

// Copying a committed template avoids two git spawns per test.
function repoAt(...segments: string[]): string {
  const dir = join(...segments);
  cpSync(templateRepoDir, dir, { recursive: true });
  return dir;
}

const sh = (body: string) => `#!/usr/bin/env sh\n${body}\n`;
const STUB_BIN = sh(['echo "BIN_RAN"', 'echo "ARGS=$*"', 'echo "PWD=$(pwd)"', "cat"].join("\n"));

/** Installs <dir>/node_modules/.bin/kumiko-pre-push and returns that .bin directory. */
function binAt(dir: string, content: string = STUB_BIN): string {
  const binDir = join(dir, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  writeExecutable(join(binDir, "kumiko-pre-push"), content);
  return binDir;
}

function runHook(
  cwd: string,
  ceilingDir: string,
  args: string[] = [],
  stdin = "",
  extraEnv: Record<string, string> = {},
  hookPath: string = HOOK_PATH,
): { output: string; exitCode: number } {
  const result = Bun.spawnSync([hookPath, ...args], {
    cwd,
    env: { ...fixtureEnv(ceilingDir), ...extraEnv },
    stdin: Buffer.from(stdin),
  });
  return {
    output: result.stdout.toString() + result.stderr.toString(),
    exitCode: result.exitCode ?? 1,
  };
}

// realpath'd by useTempDirs: macOS resolves TMPDIR through /var -> /private/var, and the hook's
// `git rev-parse --show-toplevel` output is already resolved, so PWD=<repoDir> would mismatch.
const tempDir = useTempDirs();

type Arranged = { repo: string; env?: Record<string, string> };

/** A repo two levels below $HOME=<tmp>/home, with the bin installed in `binDir`. */
function underHome(tmp: string, binDir: "." | "home", spell = (home: string) => home): Arranged {
  const home = join(tmp, "home");
  const repo = repoAt(home, "a", "repo");
  binAt(join(tmp, binDir));
  return { repo, env: { HOME: spell(home) } };
}

/** A repo in <tmp>/parent/repo whose only usable-looking bin sits in <tmp>/parent. */
function underParent(tmp: string): { parent: string; repo: string } {
  const parent = join(tmp, "parent");
  const repo = repoAt(parent, "repo");
  binAt(parent);
  return { parent, repo };
}

function nested(tmp: string, binDir: string): Arranged {
  repoAt(tmp, "outer", "enclosing");
  const repo = repoAt(tmp, "outer", "enclosing", "repo");
  binAt(join(tmp, binDir));
  return { repo };
}

function ancestorWithMode(tmp: string, mode: number): Arranged {
  const { parent, repo } = underParent(tmp);
  chmodSync(parent, mode);
  return { repo };
}

function linkTo(home: string): string {
  const link = join(dirname(home), "home-link");
  symlinkSync(home, link);
  return link;
}

describe("hooks/pre-push shim", () => {
  const hookTempDir = () => tempDir("kumiko-pre-push-shim-");

  test("no node_modules anywhere above the repo fails closed with the bun install hint", () => {
    const tmp = hookTempDir();
    // The shim only trusts user-owned, non-writable ancestors up to $HOME; this
    // precondition (no real ancestor carries the bin) keeps the test independent of that.
    let dir = tmp;
    while (true) {
      expect(existsSync(join(dir, "node_modules", ".bin", "kumiko-pre-push"))).toBe(false);
      if (dir === "/") break;
      dir = dirname(dir);
    }

    const repoDir = repoAt(tmp, "repo");
    const { output, exitCode } = runHook(repoDir, tmp);

    expect(exitCode).not.toBe(0);
    expect(output.trim().split("\n")).toEqual([
      `[pre-push] kumiko-pre-push not found in any node_modules/.bin above ${repoDir}.`,
      "Run `bun install`.",
    ]);
  });

  test("invoked outside a git repo fails closed with FATAL", () => {
    const tmp = hookTempDir();
    const notARepo = join(tmp, "not-a-repo");
    mkdirSync(notARepo, { recursive: true });

    const { output, exitCode } = runHook(notARepo, tmp);

    expect(exitCode).not.toBe(0);
    expect(output).toContain("FATAL");
  });

  test("PRE_PUSH_SKIP=1 is no bypass: with no bin anywhere the hook still fails closed", () => {
    const tmp = hookTempDir();
    const { output, exitCode } = runHook(repoAt(tmp, "repo"), tmp, [], "", { PRE_PUSH_SKIP: "1" });

    expect(exitCode).not.toBe(0);
    expect(output).toContain("kumiko-pre-push not found");
    expect(output).not.toContain("skipped");
  });

  test("repo-local bin is invoked from REPO_ROOT with args and stdin forwarded", () => {
    const tmp = hookTempDir();
    const repoDir = repoAt(tmp, "repo");
    binAt(repoDir);
    mkdirSync(join(repoDir, "sub"), { recursive: true });
    const refs = "refs/heads/a sha refs/heads/a sha";

    const args = ["origin", "https://x"];
    const { output, exitCode } = runHook(join(repoDir, "sub"), tmp, args, `${refs}\n`);

    expect(exitCode).toBe(0);
    expect(output).toContain("BIN_RAN");
    expect(output).toContain("ARGS=origin https://x");
    expect(output).toContain(`PWD=${repoDir}`);
    expect(output).toContain(refs);
  });

  test("non-zero exit from the bin propagates", () => {
    const tmp = hookTempDir();
    const repoDir = repoAt(tmp, "repo");
    binAt(repoDir, sh("exit 7"));

    expect(runHook(repoDir, tmp).exitCode).toBe(7);
  });

  test.each<[string, (tmp: string) => Arranged]>([
    ["bin in an ancestor's node_modules, none in the repo", (tmp) => underParent(tmp)],
    ["bin inside the enclosing repository", (tmp) => nested(tmp, "outer/enclosing")],
    ["bin directly in $HOME", (tmp) => underHome(tmp, "home")],
    [
      "broken repo-local symlink is skipped in favor of an ancestor's bin",
      (tmp) => {
        const { repo } = underParent(tmp);
        const localBinDir = join(repo, "node_modules", ".bin");
        mkdirSync(localBinDir, { recursive: true });
        const brokenLink = join(localBinDir, "kumiko-pre-push");
        symlinkSync(join(localBinDir, "does-not-exist"), brokenLink);
        expect(lstatSync(brokenLink).isSymbolicLink()).toBe(true);
        expect(existsSync(brokenLink)).toBe(false);
        return { repo };
      },
    ],
    [
      "world-writable .bin is skipped in favor of a trusted ancestor's bin",
      (tmp) => {
        const { repo } = underParent(tmp);
        chmodSync(binAt(repo, 'echo "PLANTED_RAN"\n'), 0o777);
        return { repo };
      },
    ],
  ])("runs the trusted bin: %s", (_name, arrange) => {
    const tmp = hookTempDir();
    const { repo, env } = arrange(tmp);

    const { output, exitCode } = runHook(repo, tmp, [], "", env);

    expect(exitCode).toBe(0);
    expect(output).toContain("BIN_RAN");
    expect(output).toContain(`PWD=${repo}`);
    expect(output).not.toContain("PLANTED_RAN");
  });

  test.each<[string, (tmp: string) => Arranged]>([
    ["bin above an enclosing repository", (tmp) => nested(tmp, "outer")],
    ["bin in a world-writable ancestor", (tmp) => ancestorWithMode(tmp, 0o777)],
    ["bin in a group-writable ancestor", (tmp) => ancestorWithMode(tmp, 0o775)],
    ["bin above $HOME", (tmp) => underHome(tmp, ".")],
    ["bin above $HOME spelled with a trailing slash", (tmp) => underHome(tmp, ".", (h) => `${h}/`)],
    ["bin above $HOME spelled as a symlink", (tmp) => underHome(tmp, ".", linkTo)],
  ])("never execs an untrusted bin: %s", (_name, arrange) => {
    const tmp = hookTempDir();
    const { repo, env } = arrange(tmp);

    const { output, exitCode } = runHook(repo, tmp, [], "", env);

    expect(exitCode).not.toBe(0);
    expect(output).not.toContain("BIN_RAN");
    expect(output).toContain("kumiko-pre-push not found in any node_modules/.bin");
  });
});

describe("repo .husky/pre-push", () => {
  const runHuskyHook = (repoDir: string, tmp: string, args: string[] = []) =>
    runHook(repoDir, tmp, args, "", {}, REPO_HUSKY_HOOK_PATH);

  test("is executable, otherwise git silently skips the active hook", () => {
    expect(() => accessSync(REPO_HUSKY_HOOK_PATH, constants.X_OK)).not.toThrow();
  });

  test("prefers the checked-out in-repo hook over a node_modules bin", () => {
    const tmp = tempDir("kumiko-pre-push-husky-");
    const repoDir = repoAt(tmp, "repo");
    binAt(repoDir, sh("echo NM_BIN"));
    const inRepoDir = join(repoDir, "packages", "guards", "src");
    mkdirSync(inRepoDir, { recursive: true });
    writeExecutable(join(inRepoDir, "pre-push.sh"), sh('echo "IN_REPO_HOOK ARGS=$*"'));

    const { output, exitCode } = runHuskyHook(repoDir, tmp, ["origin"]);

    expect(exitCode).toBe(0);
    expect(output).toContain("IN_REPO_HOOK ARGS=origin");
    expect(output).not.toContain("NM_BIN");
  });

  test("falls back to the node_modules bin when the repo has no in-repo hook", () => {
    const tmp = tempDir("kumiko-pre-push-husky-");
    const repoDir = repoAt(tmp, "repo");
    binAt(repoDir);

    const { output, exitCode } = runHuskyHook(repoDir, tmp);

    expect(exitCode).toBe(0);
    expect(output).toContain("BIN_RAN");
  });
});
