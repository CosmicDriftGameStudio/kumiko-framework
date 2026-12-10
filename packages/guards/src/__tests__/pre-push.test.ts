import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExecutablePool } from "./executable-pool";

// pre-push.sh is the POSIX-sh port of the former .husky/pre-push hook,
// shipped as a bin (kumiko-pre-push) so every repo can wire it via a thin
// shim instead of vendoring the logic. These tests exercise the real script
// at its package path (not a chmod'd copy), so a missing executable bit on
// the checked-in file fails here the same way it would in a real hook.
//
// A git hook sets GIT_DIR/GIT_WORK_TREE in its process environment; those
// vars survive into a child `bun test` run and override any `cwd` passed to
// spawned git commands. Every git subprocess below strips the inherited git
// env and pins GIT_CEILING_DIRECTORIES/GIT_CONFIG_GLOBAL to the fixture tree,
// so a run triggered by this very repo's pre-push hook can never touch the
// real repo, even by accident.

const HOOK_PATH = join(import.meta.dir, "..", "pre-push.sh");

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
  // The hook sets these itself; inherited from a run under this repo's own
  // pre-push they would leak into the fixture and break "must be unset"
  // assertions below.
  KUMIKO_CHECK_WT,
  KUMIKO_CHECK_WT_OWNER,
  KUMIKO_CLI_SCOPE,
  KUMIKO_PUSH_REPO_ROOT,
  KUMIKO_PUSH_PARENT_DIR,
  PRE_PUSH_SKIP,
  ...INHERITED_ENV
} = process.env;

function fixtureEnv(ceilingDir: string): Record<string, string> {
  return {
    ...INHERITED_ENV,
    GIT_CEILING_DIRECTORIES: ceilingDir,
    GIT_CONFIG_GLOBAL: "/dev/null",
  } as Record<string, string>;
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

function gitCommonDirOf(cwd: string, ceilingDir: string): string {
  const result = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd,
    env: fixtureEnv(ceilingDir),
  });
  return result.stdout.toString().trim();
}

let fixtureRoot = "";
let templateRepoDir = "";
let writeExecutable: (path: string, content: string) => void = () => {
  throw new Error("fixtures not initialised");
};

beforeAll(() => {
  fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), "kumiko-pre-push-fixtures-")));
  writeExecutable = createExecutablePool(join(fixtureRoot, "executables"));
  templateRepoDir = join(fixtureRoot, "template-repo");
  mkdirSync(templateRepoDir);
  runGit(["init", "-q", "."], templateRepoDir, fixtureRoot);
  runGit(
    [
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=test",
      // Detached auto-maintenance after the commit writes .git/objects/maintenance.lock while initGitRepo copies the template.
      "-c",
      "maintenance.auto=false",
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
function initGitRepo(dir: string): void {
  cpSync(templateRepoDir, dir, { recursive: true });
}

// Tracked means "in the index" — no commit needed for `git ls-files --error-unmatch` to see it.
function writeTracked(dir: string, relPath: string, content: string, ceilingDir: string): void {
  const path = join(dir, relPath);
  mkdirSync(join(dir, relPath, ".."), { recursive: true });
  writeExecutable(path, content);
  runGit(["add", relPath], dir, ceilingDir);
}

function writeUntrackedExecutable(dir: string, relPath: string, content: string): void {
  const path = join(dir, relPath);
  mkdirSync(join(dir, relPath, ".."), { recursive: true });
  writeExecutable(path, content);
}

function runHook(
  cwd: string,
  ceilingDir: string,
  extraEnv: Record<string, string> = {},
  stdin?: string,
): { output: string; exitCode: number } {
  const result = Bun.spawnSync([HOOK_PATH], {
    cwd,
    env: { ...fixtureEnv(ceilingDir), ...extraEnv },
    ...(stdin === undefined ? {} : { stdin: Buffer.from(stdin) }),
  });
  return {
    output: result.stdout.toString() + result.stderr.toString(),
    exitCode: result.exitCode ?? 1,
  };
}

const KUMIKO_STUB = [
  'console.log("MAIN_CHECK_RAN");',
  'console.log("MAIN_ARGV=" + process.argv.slice(2).join(","));',
  'console.log("MAIN_KUMIKO_CLI_SCOPE=" + (process.env.KUMIKO_CLI_SCOPE ?? "<unset>"));',
  'console.log("MAIN_KUMIKO_PUSH_REPO_ROOT=" + (process.env.KUMIKO_PUSH_REPO_ROOT ?? "<unset>"));',
  'console.log("MAIN_KUMIKO_PUSH_PARENT_DIR=" + (process.env.KUMIKO_PUSH_PARENT_DIR ?? "<unset>"));',
  'console.log("MAIN_GIT_DIR=" + (process.env.GIT_DIR ?? "<unset>"));',
  "",
].join("\n");

// Hooks run with the repo root as cwd; logging there keeps the script content
// identical across tests so the executable can be shared.
const HOOK_LOG_NAME = "hook-order.log";

function extraScript(): string {
  return [
    "#!/usr/bin/env sh",
    `echo "EXTRA_RAN" >> "$PWD/${HOOK_LOG_NAME}"`,
    'echo "EXTRA_ARGS=$*"',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: POSIX sh var expansion, not a JS template literal
    'echo "EXTRA_KUMIKO_PUSH_REPO_ROOT=${KUMIKO_PUSH_REPO_ROOT-<unset>}"',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: POSIX sh var expansion, not a JS template literal
    'echo "EXTRA_KUMIKO_PUSH_PARENT_DIR=${KUMIKO_PUSH_PARENT_DIR-<unset>}"',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: POSIX sh var expansion, not a JS template literal
    'echo "EXTRA_GIT_DIR=${GIT_DIR-<unset>}"',
    "",
  ].join("\n");
}

function extraFailingScript(): string {
  return ["#!/usr/bin/env sh", 'echo "EXTRA_FAIL_RAN"', "exit 1", ""].join("\n");
}

function checkWtScript(): string {
  return ["#!/usr/bin/env sh", `echo "CHECKWT_RAN" >> "$PWD/${HOOK_LOG_NAME}"`, "exit 0", ""].join(
    "\n",
  );
}

function fixtureTestScript(): string {
  return [
    "#!/usr/bin/env sh",
    "echo MARKER_A > marker-a.txt",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: POSIX sh var expansion, not a JS template literal
    'echo "TEST_KUMIKO_PUSH_REPO_ROOT=${KUMIKO_PUSH_REPO_ROOT-<unset>}"',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: POSIX sh var expansion, not a JS template literal
    'echo "TEST_KUMIKO_PUSH_PARENT_DIR=${KUMIKO_PUSH_PARENT_DIR-<unset>}"',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: POSIX sh var expansion, not a JS template literal
    'echo "TEST_GIT_DIR=${GIT_DIR-<unset>}"',
    "",
  ].join("\n");
}

function writeStandaloneRepo(dir: string): void {
  initGitRepo(dir);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "standalone", scripts: { test: "sh fixture-test.sh" } }),
  );
  writeExecutable(join(dir, "fixture-test.sh"), fixtureTestScript());
  writeFileSync(
    join(dir, "x.test.ts"),
    ['import { writeFileSync } from "node:fs";', 'writeFileSync("marker-b.txt", "B");', ""].join(
      "\n",
    ),
  );
}

function writeParentWorkspace(tmp: string): { parentDir: string; repoDir: string } {
  const parentDir = join(tmp, "parent");
  mkdirSync(parentDir, { recursive: true });
  writeFileSync(join(parentDir, "package.json"), JSON.stringify({ name: "cosmicdriftgamestudio" }));

  const repoDir = join(parentDir, "kumiko-framework");
  mkdirSync(join(parentDir, "kumiko-framework", "bin"), { recursive: true });
  writeFileSync(join(parentDir, "kumiko-framework", "bin", "kumiko.ts"), KUMIKO_STUB);
  return { parentDir, repoDir };
}

function writeWorktreePackageJson(dir: string, scripts: Record<string, string>): void {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts }));
  mkdirSync(join(dir, "node_modules"), { recursive: true });
}

// Each script writes a marker file in the cwd it ran with, so tests can
// confirm the worktree branch ran these in the worktree itself.
const WORKTREE_MARKER_SCRIPTS = {
  typecheck: "echo MARKER_TYPECHECK > marker-typecheck.txt",
  lint: "echo MARKER_LINT > marker-lint.txt",
  test: "echo MARKER_TEST > marker-test.txt",
  "test:dom": "echo MARKER_TESTDOM > marker-testdom.txt",
};

describe("kumiko-pre-push", () => {
  let tmp: string;

  beforeEach(() => {
    // realpathSync: macOS resolves TMPDIR through /var -> /private/var, and
    // git's --git-common-dir output is already fully resolved — without
    // this the startsWith() check below fails on a path that's genuinely
    // inside the fixture tree.
    tmp = realpathSync(mkdtempSync(join(tmpdir(), "kumiko-pre-push-")));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  describe("parent-workspace detection", () => {
    test("worktree under .wt/<name> without check-wt.sh runs its own package.json scripts, not the parent branch", () => {
      const { parentDir, repoDir } = writeParentWorkspace(tmp);
      initGitRepo(repoDir);

      const worktreeDir = join(parentDir, ".wt", "fw-3152");
      runGit(["worktree", "add", "-q", "-b", "test-branch", worktreeDir], repoDir, tmp);

      expect(
        Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], {
          cwd: worktreeDir,
          env: fixtureEnv(tmp),
        })
          .stdout.toString()
          .trim(),
      ).toStartWith(tmp);

      writeWorktreePackageJson(worktreeDir, WORKTREE_MARKER_SCRIPTS);

      const { output, exitCode } = runHook(worktreeDir, tmp);

      expect(output).toContain("worktree without scripts/check-wt.sh");
      expect(output).not.toContain("MAIN_CHECK_RAN");
      expect(output).not.toContain("bun check (scoped:");
      expect(output).not.toContain("scoped: fw-3152");
      expect(readFileSync(join(worktreeDir, "marker-typecheck.txt"), "utf-8")).toContain(
        "MARKER_TYPECHECK",
      );
      expect(readFileSync(join(worktreeDir, "marker-lint.txt"), "utf-8")).toContain("MARKER_LINT");
      expect(readFileSync(join(worktreeDir, "marker-test.txt"), "utf-8")).toContain("MARKER_TEST");
      expect(readFileSync(join(worktreeDir, "marker-testdom.txt"), "utf-8")).toContain(
        "MARKER_TESTDOM",
      );
      expect(exitCode).toBe(0);
    });

    test("regular checkout one level under the parent still takes the parent branch", () => {
      const { repoDir } = writeParentWorkspace(tmp);
      initGitRepo(repoDir);

      const { output, exitCode } = runHook(repoDir, tmp);

      expect(output).toContain("bun check (scoped: kumiko-framework)");
      expect(output).toContain("MAIN_KUMIKO_CLI_SCOPE=kumiko-framework");
      expect(exitCode).toBe(0);
    });

    test("PRE_PUSH_SKIP=1 is no bypass: the main check still runs", () => {
      const { repoDir } = writeParentWorkspace(tmp);
      initGitRepo(repoDir);

      const { output, exitCode } = runHook(repoDir, tmp, { PRE_PUSH_SKIP: "1" });

      expect(output).not.toContain("hook skipped");
      expect(output).toContain("MAIN_CHECK_RAN");
      expect(exitCode).toBe(0);
    });

    test("standalone clone with no cosmicdriftgamestudio ancestor falls back to the package.json test script", () => {
      const standaloneDir = join(tmp, "standalone-clone");
      writeStandaloneRepo(standaloneDir);

      const { output, exitCode } = runHook(standaloneDir, tmp);

      expect(output).toContain("bun run test (standalone)");
      expect(readFileSync(join(standaloneDir, "marker-a.txt"), "utf-8")).toContain("MARKER_A");
      expect(exitCode).toBe(0);
    });
  });

  describe("standalone runs the package.json test script, not a bare bun test", () => {
    test("marker A from the script is written, marker B from a stray *.test.ts is not", async () => {
      const standaloneDir = join(tmp, "standalone-script");
      writeStandaloneRepo(standaloneDir);

      const { exitCode } = runHook(standaloneDir, tmp);

      expect(exitCode).toBe(0);
      expect(Bun.file(join(standaloneDir, "marker-a.txt")).size).toBeGreaterThan(0);
      expect(await Bun.file(join(standaloneDir, "marker-b.txt")).exists()).toBe(false);
    });
  });

  describe("standalone clone runs the guards when the repo declares them", () => {
    function writeStandaloneWithGuards(dir: string, guardsExitCode: number | undefined): string {
      writeStandaloneRepo(dir);
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({
          name: "standalone",
          scripts: { test: "sh fixture-test.sh" },
          devDependencies: { "@cosmicdrift/kumiko-guards": "1.0.0" },
        }),
      );
      if (guardsExitCode !== undefined) {
        writeUntrackedExecutable(
          dir,
          "node_modules/.bin/kumiko-guards",
          [
            "#!/usr/bin/env sh",
            'echo "$*" >> "$PWD/kumiko-guards.log"',
            `exit ${guardsExitCode}`,
            "",
          ].join("\n"),
        );
      }
      return join(dir, "kumiko-guards.log");
    }

    test("guards and checks run after the tests", () => {
      const standaloneDir = join(tmp, "standalone-guards");
      const guardsLog = writeStandaloneWithGuards(standaloneDir, 0);

      const { exitCode } = runHook(standaloneDir, tmp);

      expect(exitCode).toBe(0);
      expect(readFileSync(join(standaloneDir, "marker-a.txt"), "utf-8")).toContain("MARKER_A");
      expect(readFileSync(guardsLog, "utf-8").trim().split("\n").sort()).toEqual([
        "checks",
        "guards",
      ]);
    });

    test("a failing guard refuses the push", () => {
      const standaloneDir = join(tmp, "standalone-guards-fail");
      writeStandaloneWithGuards(standaloneDir, 1);

      const { output, exitCode } = runHook(standaloneDir, tmp);

      expect(exitCode).toBe(1);
      expect(output).toContain("[pre-push] guard check failed:");
    });

    test("a declared but unresolvable guards bin refuses the push", () => {
      const standaloneDir = join(tmp, "standalone-guards-missing");
      writeStandaloneWithGuards(standaloneDir, undefined);

      const { output, exitCode } = runHook(standaloneDir, tmp);

      expect(exitCode).toBe(1);
      expect(output).toContain("FATAL: kumiko-guards: not resolvable in worktree/parent");
    });

    test("a repo without the guards dependency skips them", () => {
      const standaloneDir = join(tmp, "standalone-no-guards");
      writeStandaloneRepo(standaloneDir);

      const { output, exitCode } = runHook(standaloneDir, tmp);

      expect(exitCode).toBe(0);
      expect(output).toContain("kumiko-guards: not a dependency of this repo, skipped");
    });
  });

  describe("standalone clone without a usable test script refuses the push", () => {
    test("package.json without scripts.test", () => {
      const standaloneDir = join(tmp, "standalone-no-test-script");
      initGitRepo(standaloneDir);
      writeFileSync(
        join(standaloneDir, "package.json"),
        JSON.stringify({ name: "x", scripts: { lint: "true" } }),
      );

      const { output, exitCode } = runHook(standaloneDir, tmp);

      expect(exitCode).not.toBe(0);
      expect(output).toContain('without a package.json "test" script');
      expect(output).not.toContain("was not found");
      expect(output).not.toContain("Script not found");
    });

    test("no package.json at all", () => {
      const standaloneDir = join(tmp, "standalone-no-package-json");
      initGitRepo(standaloneDir);

      const { output, exitCode } = runHook(standaloneDir, tmp);

      expect(exitCode).not.toBe(0);
      expect(output).toContain('without a package.json "test" script');
      expect(output).not.toContain("was not found");
      expect(output).not.toContain("Script not found");
    });

    test("a throwing top-level bunfig preload does not fake a missing test script", () => {
      const standaloneDir = join(tmp, "standalone-throwing-preload");
      writeStandaloneRepo(standaloneDir);
      writeFileSync(join(standaloneDir, "bunfig.toml"), 'preload = ["./boom.ts"]\n');
      writeFileSync(join(standaloneDir, "boom.ts"), 'throw new Error("boom");\n');

      const { output } = runHook(standaloneDir, tmp);

      expect(output).not.toContain('without a package.json "test" script');
      expect(readFileSync(join(standaloneDir, "marker-a.txt"), "utf-8")).toContain("MARKER_A");
    });
  });

  describe("worktree install check", () => {
    const INSTALL_HINT = "worktree not installed: run 'bun install --frozen-lockfile'";

    function setupWorktreeWithPackageJson(): string {
      const { parentDir, repoDir } = writeParentWorkspace(tmp);
      initGitRepo(repoDir);
      const worktreeDir = join(parentDir, ".wt", "fw-4284");
      runGit(["worktree", "add", "-q", "-b", "test-branch", worktreeDir], repoDir, tmp);
      writeFileSync(
        join(worktreeDir, "package.json"),
        JSON.stringify({ scripts: WORKTREE_MARKER_SCRIPTS }),
      );
      return worktreeDir;
    }

    test("worktree without node_modules aborts before any check runs", () => {
      const worktreeDir = setupWorktreeWithPackageJson();

      const { output, exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).toBe(1);
      expect(output).toContain(`${INSTALL_HINT} in ${worktreeDir}`);
      expect(existsSync(join(worktreeDir, "marker-typecheck.txt"))).toBe(false);
      expect(existsSync(join(worktreeDir, "marker-test.txt"))).toBe(false);
    });

    test("worktree with node_modules gets no install hint", () => {
      const worktreeDir = setupWorktreeWithPackageJson();
      mkdirSync(join(worktreeDir, "node_modules"));

      const { output, exitCode } = runHook(worktreeDir, tmp);

      expect(output).not.toContain(INSTALL_HINT);
      expect(exitCode).toBe(0);
    });

    test("main checkout without node_modules is not aborted by this check", () => {
      const { repoDir } = writeParentWorkspace(tmp);
      initGitRepo(repoDir);
      writeFileSync(join(repoDir, "package.json"), JSON.stringify({ name: "kumiko-framework" }));

      const { output, exitCode } = runHook(repoDir, tmp);

      expect(output).not.toContain(INSTALL_HINT);
      expect(exitCode).toBe(0);
    });
  });

  describe("scripts/check-wt.sh", () => {
    test("untracked but executable check-wt.sh is not run", () => {
      const { parentDir, repoDir } = writeParentWorkspace(tmp);
      initGitRepo(repoDir);
      const worktreeDir = join(parentDir, ".wt", "fw-3152");
      runGit(["worktree", "add", "-q", "-b", "test-branch", worktreeDir], repoDir, tmp);

      writeUntrackedExecutable(
        worktreeDir,
        "scripts/check-wt.sh",
        ["#!/usr/bin/env sh", 'echo "CHECKWT_RAN"', "exit 0", ""].join("\n"),
      );

      const { output } = runHook(worktreeDir, tmp);

      expect(output).not.toContain("worktree detected");
      expect(output).not.toContain("CHECKWT_RAN");
      expect(output).toContain("worktree without scripts/check-wt.sh");
      expect(output).not.toContain("MAIN_CHECK_RAN");
    });
  });

  describe("re-entry from a wrapping check-wt.sh", () => {
    function wrappingCheckWt(spawnAsChild: boolean): string {
      return [
        "#!/usr/bin/env sh",
        `echo "CHECKWT_RAN" >> "$PWD/${HOOK_LOG_NAME}"`,
        `${spawnAsChild ? "" : "exec "}"${HOOK_PATH}"`,
        "",
      ].join("\n");
    }

    function setupWorktree(checkWt: string): string {
      const { parentDir, repoDir } = writeParentWorkspace(tmp);
      initGitRepo(repoDir);
      const worktreeDir = join(parentDir, ".wt", "fw-3152");
      runGit(["worktree", "add", "-q", "-b", "test-branch", worktreeDir], repoDir, tmp);
      writeTracked(worktreeDir, "scripts/check-wt.sh", checkWt, tmp);
      writeWorktreePackageJson(worktreeDir, WORKTREE_MARKER_SCRIPTS);
      return worktreeDir;
    }

    for (const spawnAsChild of [false, true]) {
      test(`a check-wt.sh that ${spawnAsChild ? "spawns" : "execs"} the hook is not re-entered; the worktree package.json scripts run`, () => {
        const worktreeDir = setupWorktree(wrappingCheckWt(spawnAsChild));

        const { exitCode } = runHook(worktreeDir, tmp);

        const log = readFileSync(join(worktreeDir, HOOK_LOG_NAME), "utf-8");
        expect(log.match(/CHECKWT_RAN/g)).toHaveLength(1);
        expect(readFileSync(join(worktreeDir, "marker-typecheck.txt"), "utf-8")).toContain(
          "MARKER_TYPECHECK",
        );
        expect(exitCode).toBe(0);
      });
    }

    describe("pre-flight steps run once per push", () => {
      function setupWorktreeWithPreflight(checkWt = wrappingCheckWt(false)): {
        worktreeDir: string;
        stubPath: string;
      } {
        const worktreeDir = setupWorktree(checkWt);
        writeTracked(worktreeDir, "scripts/pre-push-extra.sh", extraScript(), tmp);
        runGit(["update-ref", "refs/remotes/origin/main", "HEAD"], worktreeDir, tmp);
        const stubDir = join(tmp, "stub-bin");
        mkdirSync(stubDir);
        writeExecutable(
          join(stubDir, "gitleaks"),
          '#!/usr/bin/env sh\necho "$*" >> "$PWD/gitleaks.log"\nexit 0\n',
        );
        return { worktreeDir, stubPath: `${stubDir}:${process.env["PATH"] ?? ""}` };
      }

      test("a push through the wrapping check-wt.sh runs extra and the secret scan once, on the pushed sha", () => {
        const { worktreeDir, stubPath } = setupWorktreeWithPreflight();
        const sha = "a".repeat(40);

        const { output, exitCode } = runHook(
          worktreeDir,
          tmp,
          { PATH: stubPath },
          `refs/heads/x ${sha} refs/heads/x ${"0".repeat(40)}\n`,
        );

        expect(exitCode).toBe(0);
        expect(output).toContain("re-entered from scripts/check-wt.sh");
        const log = readFileSync(join(worktreeDir, HOOK_LOG_NAME), "utf-8");
        expect(log.match(/EXTRA_RAN/g)).toHaveLength(1);
        expect(log.match(/CHECKWT_RAN/g)).toHaveLength(1);
        expect(readFileSync(join(worktreeDir, "gitleaks.log"), "utf-8").trim().split("\n")).toEqual(
          [`git --no-banner --redact --log-opts=origin/main..${sha} .`],
        );
        expect(readFileSync(join(worktreeDir, "marker-test.txt"), "utf-8")).toContain(
          "MARKER_TEST",
        );
      });

      test.each([
        { label: "no nonce", nonce: undefined },
        { label: "a wrong nonce", nonce: "0123456789abcdef" },
      ])(
        "an exported owner pid of a live ancestor with $label does not skip extra and the secret scan",
        ({ nonce }) => {
          const { worktreeDir, stubPath } = setupWorktreeWithPreflight(checkWtScript());

          const { output, exitCode } = runHook(
            worktreeDir,
            tmp,
            {
              PATH: stubPath,
              KUMIKO_CHECK_WT_OWNER: String(process.pid),
              ...(nonce !== undefined && { KUMIKO_CHECK_WT_NONCE: nonce }),
            },
            `refs/heads/x ${"a".repeat(40)} refs/heads/x ${"0".repeat(40)}\n`,
          );

          expect(exitCode).toBe(0);
          expect(output).not.toContain("re-entered from scripts/check-wt.sh");
          const log = readFileSync(join(worktreeDir, HOOK_LOG_NAME), "utf-8");
          expect(log.match(/EXTRA_RAN/g)).toHaveLength(1);
          expect(log.match(/CHECKWT_RAN/g)).toHaveLength(1);
          expect(existsSync(join(worktreeDir, "gitleaks.log"))).toBe(true);
        },
      );

      test("a nonce file matching the env nonce does not make a non-check-wt ancestor an owner", () => {
        const { worktreeDir, stubPath } = setupWorktreeWithPreflight(checkWtScript());
        const nonce = "abcdef0123456789";
        const nonceFile = join(gitCommonDirOf(worktreeDir, tmp), `kumiko-prepush-${process.pid}`);
        writeFileSync(nonceFile, `${nonce}\n`);

        const { output } = runHook(worktreeDir, tmp, {
          PATH: stubPath,
          KUMIKO_CHECK_WT_OWNER: String(process.pid),
          KUMIKO_CHECK_WT_NONCE: nonce,
        });

        expect(output).not.toContain("re-entered from scripts/check-wt.sh");
        expect(
          readFileSync(join(worktreeDir, HOOK_LOG_NAME), "utf-8").match(/EXTRA_RAN/g),
        ).toHaveLength(1);
      });

      test("a finished run's nonce file is swept by the next outer run", () => {
        const { worktreeDir, stubPath } = setupWorktreeWithPreflight(checkWtScript());
        const commonDir = gitCommonDirOf(worktreeDir, tmp);
        const stale = join(commonDir, "kumiko-prepush-999999999");
        writeFileSync(stale, "deadbeef\n");

        runHook(worktreeDir, tmp, { PATH: stubPath });

        expect(existsSync(stale)).toBe(false);
      });

      test("check-wt.sh run by hand still runs extra and the secret scan once", () => {
        const { worktreeDir, stubPath } = setupWorktreeWithPreflight();

        const result = Bun.spawnSync([join(worktreeDir, "scripts", "check-wt.sh")], {
          cwd: worktreeDir,
          env: { ...fixtureEnv(tmp), PATH: stubPath },
        });

        expect(result.exitCode).toBe(0);
        const log = readFileSync(join(worktreeDir, HOOK_LOG_NAME), "utf-8");
        expect(log.match(/EXTRA_RAN/g)).toHaveLength(1);
        expect(readFileSync(join(worktreeDir, "gitleaks.log"), "utf-8").trim().split("\n")).toEqual(
          ["git --no-banner --redact --log-opts=origin/main..HEAD ."],
        );
        expect(readFileSync(join(worktreeDir, "marker-test.txt"), "utf-8")).toContain(
          "MARKER_TEST",
        );
      });
    });

    test("a freely exported KUMIKO_CHECK_WT does not skip the tracked check-wt.sh", () => {
      const worktreeDir = setupWorktree(checkWtScript());

      const { output, exitCode } = runHook(worktreeDir, tmp, {
        KUMIKO_CHECK_WT: "1",
        KUMIKO_CHECK_WT_OWNER: "1",
      });

      expect(output).toContain("worktree detected");
      expect(readFileSync(join(worktreeDir, HOOK_LOG_NAME), "utf-8")).toContain("CHECKWT_RAN");
      expect(exitCode).toBe(0);
    });
  });

  describe("worktree without scripts/check-wt.sh runs package.json scripts", () => {
    function setupWorktree(scripts: Record<string, string>): string {
      const { parentDir, repoDir } = writeParentWorkspace(tmp);
      initGitRepo(repoDir);
      const worktreeDir = join(parentDir, ".wt", "fw-3152");
      runGit(["worktree", "add", "-q", "-b", "test-branch", worktreeDir], repoDir, tmp);
      writeWorktreePackageJson(worktreeDir, scripts);
      return worktreeDir;
    }

    test("a failing script is reported, but later declared scripts still run", () => {
      const worktreeDir = setupWorktree({
        typecheck: "exit 1",
        test: WORKTREE_MARKER_SCRIPTS.test,
      });

      const { output, exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).not.toBe(0);
      expect(output).toContain("[pre-push] worktree check failed: typecheck");
      expect(readFileSync(join(worktreeDir, "marker-test.txt"), "utf-8")).toContain("MARKER_TEST");
    });

    test("undeclared optional scripts are skipped, only test runs", () => {
      const worktreeDir = setupWorktree({ test: WORKTREE_MARKER_SCRIPTS.test });

      const { output, exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).toBe(0);
      expect(output).toContain("typecheck: no script, skipped");
      expect(output).toContain("lint: no script, skipped");
      expect(output).toContain("test:dom: no script, skipped");
      expect(output).toContain("test:lib-coverage: no script, skipped");
      expect(readFileSync(join(worktreeDir, "marker-test.txt"), "utf-8")).toContain("MARKER_TEST");
    });

    test("test:lib-coverage runs after test when declared", () => {
      const worktreeDir = setupWorktree({
        // The delay lets a parallel test:lib-coverage lane log first, so the order assertion catches that regression.
        test: `sleep 0.3 && echo test >> ${HOOK_LOG_NAME}`,
        "test:lib-coverage": `echo test:lib-coverage >> ${HOOK_LOG_NAME}`,
      });

      const { exitCode } = runHook(worktreeDir, tmp, { KUMIKO_PRE_PUSH_POOL: "4" });

      expect(exitCode).toBe(0);
      const logged = readFileSync(join(worktreeDir, HOOK_LOG_NAME), "utf-8").trim().split("\n");
      expect(logged).toEqual(["test", "test:lib-coverage"]);
    });

    test("a worktree without a test script refuses the push", () => {
      const worktreeDir = setupWorktree({ lint: "true" });

      const { output, exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).not.toBe(0);
      expect(output).toContain('FATAL: worktree without a package.json "test" script');
      expect(output).not.toContain("MAIN_CHECK_RAN");
    });

    // Guard steps run in parallel lanes, so their log order is not fixed.
    function logLines(path: string): string[] {
      return readFileSync(path, "utf-8").trim().split("\n").sort();
    }

    function writeFakeGuardBin(worktreeDir: string, name: string, exitCode: number): string {
      const logName = `${name}.log`;
      writeUntrackedExecutable(
        worktreeDir,
        `node_modules/.bin/${name}`,
        ["#!/usr/bin/env sh", `echo "$*" >> "$PWD/${logName}"`, `exit ${exitCode}`, ""].join("\n"),
      );
      return join(worktreeDir, logName);
    }

    test("guard bins run with CI arguments when resolvable", () => {
      const worktreeDir = setupWorktree({ test: WORKTREE_MARKER_SCRIPTS.test });
      const guardsLog = writeFakeGuardBin(worktreeDir, "kumiko-guards", 0);

      const { exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).toBe(0);
      expect(logLines(guardsLog)).toEqual([
        "checks",
        "comment-lang --touched --base=origin/main",
        "guards",
        "public-exports-changelog --base=origin/main",
      ]);
    });

    test("test:dom runs after test", () => {
      const worktreeDir = setupWorktree({
        typecheck: `echo typecheck >> ${HOOK_LOG_NAME}`,
        test: `echo test >> ${HOOK_LOG_NAME}`,
        "test:dom": `echo test:dom >> ${HOOK_LOG_NAME}`,
      });

      const { exitCode } = runHook(worktreeDir, tmp, { KUMIKO_PRE_PUSH_POOL: "4" });

      expect(exitCode).toBe(0);
      const logged = readFileSync(join(worktreeDir, HOOK_LOG_NAME), "utf-8").trim().split("\n");
      expect([...logged].sort()).toEqual(["test", "test:dom", "typecheck"]);
      expect(logged.indexOf("test")).toBeLessThan(logged.indexOf("test:dom"));
    });

    test("declared uiRoots add the UI guards, as in kumiko check", () => {
      const worktreeDir = setupWorktree({ test: WORKTREE_MARKER_SCRIPTS.test });
      writeFileSync(join(worktreeDir, "kumiko.json"), JSON.stringify({ uiRoots: ["src/web"] }));
      const guardsLog = writeFakeGuardBin(worktreeDir, "kumiko-guards", 0);

      const { exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).toBe(0);
      expect(logLines(guardsLog)).toEqual([
        "checks",
        "comment-lang --touched --base=origin/main",
        "guards",
        "public-exports-changelog --base=origin/main",
        "ui",
      ]);
    });

    test("empty uiRoots skip the UI guards", () => {
      const worktreeDir = setupWorktree({ test: WORKTREE_MARKER_SCRIPTS.test });
      writeFileSync(join(worktreeDir, "kumiko.json"), JSON.stringify({ uiRoots: [] }));
      const guardsLog = writeFakeGuardBin(worktreeDir, "kumiko-guards", 0);

      const { output } = runHook(worktreeDir, tmp);

      expect(output).toContain("ui: no uiRoots in kumiko.json, skipped");
      expect(readFileSync(guardsLog, "utf-8")).not.toContain("ui");
    });

    test("the kumiko-guards repo runs its checked-out cli.ts instead of a node_modules bin", () => {
      const worktreeDir = setupWorktree({ test: WORKTREE_MARKER_SCRIPTS.test });
      const binLog = writeFakeGuardBin(worktreeDir, "kumiko-guards", 0);
      mkdirSync(join(worktreeDir, "packages", "guards", "src"), { recursive: true });
      writeFileSync(
        join(worktreeDir, "packages", "guards", "package.json"),
        JSON.stringify({ name: "@cosmicdrift/kumiko-guards" }),
      );
      writeFileSync(
        join(worktreeDir, "packages", "guards", "src", "cli.ts"),
        'import { appendFileSync } from "node:fs";\nappendFileSync("in-repo-cli.log", process.argv.slice(2).join(" ") + "\\n");\n',
      );

      const { exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).toBe(0);
      expect(logLines(join(worktreeDir, "in-repo-cli.log"))).toEqual([
        "checks",
        "comment-lang --touched --base=origin/main",
        "guards",
        "public-exports-changelog --base=origin/main",
      ]);
      expect(existsSync(binLog)).toBe(false);
    });

    test("a failing guard bin refuses the push and is named in the failure line", () => {
      const worktreeDir = setupWorktree({ test: WORKTREE_MARKER_SCRIPTS.test });
      const guardsLog = writeFakeGuardBin(worktreeDir, "kumiko-guards", 1);

      const { output, exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).toBe(1);
      expect(output).toContain("[pre-push] worktree check failed: guards checks comment-lang");
      expect(readFileSync(guardsLog, "utf-8")).toContain("comment-lang --touched");
    });

    test("a repo that declares the guards package but cannot resolve the bin refuses the push", () => {
      const worktreeDir = setupWorktree({ test: WORKTREE_MARKER_SCRIPTS.test });
      writeFileSync(
        join(worktreeDir, "package.json"),
        JSON.stringify({
          scripts: WORKTREE_MARKER_SCRIPTS,
          devDependencies: { "@cosmicdrift/kumiko-guards": "1.0.0" },
        }),
      );

      const { output, exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).toBe(1);
      expect(output).toContain("FATAL: kumiko-guards: not resolvable in worktree/parent");
    });

    test("a repo without the guards dependency skips the guards", () => {
      const worktreeDir = setupWorktree({ test: WORKTREE_MARKER_SCRIPTS.test });

      const { output, exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).toBe(0);
      expect(output).toContain("kumiko-guards: not a dependency of this repo, skipped");
    });
  });

  describe("scripts/pre-push-extra.sh", () => {
    test("untracked but executable extra is not run", async () => {
      const standaloneDir = join(tmp, "standalone-extra-untracked");
      writeStandaloneRepo(standaloneDir);
      writeUntrackedExecutable(standaloneDir, "scripts/pre-push-extra.sh", extraScript());

      const { output, exitCode } = runHook(standaloneDir, tmp);

      expect(output).not.toContain("EXTRA_RAN");
      expect(exitCode).toBe(0);
      expect(await Bun.file(join(standaloneDir, HOOK_LOG_NAME)).exists()).toBe(false);
    });

    test("tracked extra exiting non-zero aborts before the main check", () => {
      const standaloneDir = join(tmp, "standalone-extra-fail");
      writeStandaloneRepo(standaloneDir);
      writeTracked(standaloneDir, "scripts/pre-push-extra.sh", extraFailingScript(), tmp);

      const { output, exitCode } = runHook(standaloneDir, tmp);

      expect(output).toContain("EXTRA_FAIL_RAN");
      expect(output).not.toContain("MARKER_A");
      expect(exitCode).not.toBe(0);
    });

    test("tracked extra runs before scripts/check-wt.sh in the worktree branch", () => {
      const { parentDir, repoDir } = writeParentWorkspace(tmp);
      initGitRepo(repoDir);
      const worktreeDir = join(parentDir, ".wt", "fw-3152");
      runGit(["worktree", "add", "-q", "-b", "test-branch", worktreeDir], repoDir, tmp);

      writeTracked(worktreeDir, "scripts/pre-push-extra.sh", extraScript(), tmp);
      writeTracked(worktreeDir, "scripts/check-wt.sh", checkWtScript(), tmp);

      const { exitCode } = runHook(worktreeDir, tmp);

      expect(exitCode).toBe(0);
      const logContent = readFileSync(join(worktreeDir, HOOK_LOG_NAME), "utf-8");
      expect(logContent.indexOf("EXTRA_RAN")).toBeGreaterThanOrEqual(0);
      expect(logContent.indexOf("CHECKWT_RAN")).toBeGreaterThan(logContent.indexOf("EXTRA_RAN"));
    });

    test("extra sees KUMIKO_PUSH_REPO_ROOT/PARENT_DIR, main check sees only REPO_ROOT", () => {
      const { parentDir, repoDir } = writeParentWorkspace(tmp);
      initGitRepo(repoDir);
      writeTracked(repoDir, "scripts/pre-push-extra.sh", extraScript(), tmp);

      const { output } = runHook(repoDir, tmp);

      expect(output).toContain(`EXTRA_KUMIKO_PUSH_REPO_ROOT=${repoDir}`);
      expect(output).toContain(`EXTRA_KUMIKO_PUSH_PARENT_DIR=${parentDir}`);
      expect(output).toContain(`MAIN_KUMIKO_PUSH_REPO_ROOT=${repoDir}`);
      expect(output).toContain("MAIN_KUMIKO_PUSH_PARENT_DIR=<unset>");
    });

    test("standalone: extra sees an empty KUMIKO_PUSH_PARENT_DIR, test script sees none", () => {
      const standaloneDir = join(tmp, "standalone-env");
      writeStandaloneRepo(standaloneDir);
      writeTracked(standaloneDir, "scripts/pre-push-extra.sh", extraScript(), tmp);

      const { output } = runHook(standaloneDir, tmp);

      expect(output).toContain(`EXTRA_KUMIKO_PUSH_REPO_ROOT=${standaloneDir}`);
      expect(output).toContain("EXTRA_KUMIKO_PUSH_PARENT_DIR=");
      expect(output).not.toContain("EXTRA_KUMIKO_PUSH_PARENT_DIR=<unset>");
      expect(output).toContain("TEST_KUMIKO_PUSH_PARENT_DIR=<unset>");
    });

    test("a GIT_DIR set in the hook's own environment does not leak into extra or the test script", () => {
      const standaloneDir = join(tmp, "standalone-gitdir-leak");
      writeStandaloneRepo(standaloneDir);
      writeTracked(standaloneDir, "scripts/pre-push-extra.sh", extraScript(), tmp);

      const { output } = runHook(standaloneDir, tmp, { GIT_DIR: join(standaloneDir, ".git") });

      expect(output).toContain("EXTRA_GIT_DIR=<unset>");
      expect(output).toContain("TEST_GIT_DIR=<unset>");
    });

    test("extra receives the hook's positional arguments", () => {
      const standaloneDir = join(tmp, "standalone-argv");
      writeStandaloneRepo(standaloneDir);
      writeTracked(standaloneDir, "scripts/pre-push-extra.sh", extraScript(), tmp);

      const result = Bun.spawnSync([HOOK_PATH, "origin", "refs/heads/main"], {
        cwd: standaloneDir,
        env: fixtureEnv(tmp),
      });
      const output = result.stdout.toString() + result.stderr.toString();

      expect(output).toContain("EXTRA_ARGS=origin refs/heads/main");
    });
  });

  describe("upgrade-state guard", () => {
    function writeMarker(dir: string, version: string): void {
      mkdirSync(join(dir, ".kumiko"), { recursive: true });
      writeFileSync(join(dir, ".kumiko", "upgrade-state.json"), JSON.stringify({ version }));
    }

    test("no marker — guard is not run, main check still runs", () => {
      const standaloneDir = join(tmp, "standalone-no-marker");
      writeStandaloneRepo(standaloneDir);

      const { output, exitCode } = runHook(standaloneDir, tmp);

      expect(output).not.toContain("upgrade-state guard");
      expect(output).toContain("bun run test (standalone)");
      expect(exitCode).toBe(0);
    });

    test("marker present, guard fails (no kumiko-upgrade bin installed) — push refused before the main check", () => {
      const standaloneDir = join(tmp, "standalone-marker-guard-fails");
      writeStandaloneRepo(standaloneDir);
      // The guard's own resolveRepoRoots() needs a derivable src/ layout, or
      // it treats the fixture as "not a checkout" and skips without checking.
      mkdirSync(join(standaloneDir, "src"), { recursive: true });
      writeMarker(standaloneDir, "1.0.0");

      const { output, exitCode } = runHook(standaloneDir, tmp);

      expect(output).toContain(".kumiko/upgrade-state.json present — running upgrade-state guard");
      expect(output).toContain("upgrade-state guard failed — refusing push");
      expect(output).not.toContain("bun run test (standalone)");
      expect(output).not.toContain("MARKER_A");
      expect(exitCode).not.toBe(0);
    });

    test("guard-upgrade-state.ts not found next to the resolved script location fails closed", () => {
      const standaloneDir = join(tmp, "standalone-guard-missing");
      writeStandaloneRepo(standaloneDir);
      writeMarker(standaloneDir, "1.0.0");

      const copyDir = join(tmp, "hook-copy-without-guard");
      mkdirSync(copyDir, { recursive: true });
      const copyPath = join(copyDir, "pre-push.sh");
      writeExecutable(copyPath, readFileSync(HOOK_PATH, "utf-8"));

      const result = Bun.spawnSync([copyPath], { cwd: standaloneDir, env: fixtureEnv(tmp) });
      const output = result.stdout.toString() + result.stderr.toString();

      expect(result.exitCode).not.toBe(0);
      expect(output).toContain(
        "FATAL: guard-upgrade-state.ts not found next to resolved script location",
      );
    });

    test("hook invoked via a symlink still resolves guard-upgrade-state.ts next to the real script", () => {
      const standaloneDir = join(tmp, "standalone-guard-symlink");
      writeStandaloneRepo(standaloneDir);
      mkdirSync(join(standaloneDir, "src"), { recursive: true });
      writeMarker(standaloneDir, "1.0.0");

      const binDir = join(tmp, "bin-symlink");
      mkdirSync(binDir, { recursive: true });
      const symlinkPath = join(binDir, "kumiko-pre-push");
      symlinkSync(HOOK_PATH, symlinkPath);

      const result = Bun.spawnSync([symlinkPath], { cwd: standaloneDir, env: fixtureEnv(tmp) });
      const output = result.stdout.toString() + result.stderr.toString();

      expect(output).not.toContain("FATAL: guard-upgrade-state.ts not found");
      expect(output).toContain(".kumiko/upgrade-state.json present — running upgrade-state guard");
      expect(result.exitCode).not.toBe(0);
    });
  });

  describe("gitleaks secret scan", () => {
    // A dev machine may have gitleaks on PATH: replace each PATH dir that has it
    // by a symlink mirror without it, so the other tools there (git, bun) stay reachable.
    function pathWithoutGitleaks(): string {
      return (process.env["PATH"] ?? "")
        .split(":")
        .map((dir, index) => {
          if (!dir || !existsSync(join(dir, "gitleaks"))) return dir;
          const mirror = join(tmp, `path-mirror-${index}`);
          mkdirSync(mirror);
          for (const name of readdirSync(dir)) {
            if (name === "gitleaks") continue;
            try {
              symlinkSync(join(dir, name), join(mirror, name));
            } catch {
              // Duplicate or unreadable entry: not needed by the hook.
            }
          }
          return mirror;
        })
        .join(":");
    }

    function writeStandaloneRepoWithOriginMain(): string {
      const dir = join(tmp, "repo");
      writeStandaloneRepo(dir);
      runGit(["update-ref", "refs/remotes/origin/main", "HEAD"], dir, tmp);
      return dir;
    }

    test("missing binary warns and lets the push through", () => {
      const dir = writeStandaloneRepoWithOriginMain();

      const { output, exitCode } = runHook(dir, tmp, { PATH: pathWithoutGitleaks() });

      expect(exitCode).toBe(0);
      expect(output).toContain(
        "gitleaks not installed — secret scan skipped. Install: brew install gitleaks",
      );
    });

    test("a finding from gitleaks blocks the push before the main check", () => {
      const dir = writeStandaloneRepoWithOriginMain();
      const stubDir = join(tmp, "stub-bin");
      mkdirSync(stubDir);
      writeExecutable(
        join(stubDir, "gitleaks"),
        '#!/usr/bin/env sh\necho "GITLEAKS_ARGS=$*"\nexit 1\n',
      );

      const { output, exitCode } = runHook(dir, tmp, {
        PATH: `${stubDir}:${process.env["PATH"] ?? ""}`,
      });

      expect(exitCode).toBe(1);
      expect(output).toContain(
        "GITLEAKS_ARGS=git --no-banner --redact --log-opts=origin/main..HEAD .",
      );
      expect(output).toContain("gitleaks found secrets — refusing push");
      expect(output).not.toContain("bun run test (standalone)");
    });

    test("scans the pushed shas from stdin, skips deletes", () => {
      const dir = writeStandaloneRepoWithOriginMain();
      const stubDir = join(tmp, "stub-bin");
      mkdirSync(stubDir);
      writeExecutable(
        join(stubDir, "gitleaks"),
        '#!/usr/bin/env sh\necho "GITLEAKS_ARGS=$*"\nexit 0\n',
      );
      const zeroSha = "0".repeat(40);
      const sha = "a".repeat(40);

      const { output, exitCode } = runHook(
        dir,
        tmp,
        { PATH: `${stubDir}:${process.env["PATH"] ?? ""}` },
        `refs/heads/x ${sha} refs/heads/x ${zeroSha}\n(delete) ${zeroSha} refs/heads/gone ${sha}\n`,
      );

      expect(exitCode).toBe(0);
      expect(output).toContain(`--log-opts=origin/main..${sha} .`);
      expect(output).not.toContain("origin/main..HEAD");
      expect(output.match(/GITLEAKS_ARGS=/g)?.length).toBe(1);
    });

    test("a delete-only push runs no secret scan", () => {
      const dir = writeStandaloneRepoWithOriginMain();
      const stubDir = join(tmp, "stub-bin");
      mkdirSync(stubDir);
      writeExecutable(join(stubDir, "gitleaks"), "#!/usr/bin/env sh\nexit 1\n");
      const zeroSha = "0".repeat(40);

      const { output, exitCode } = runHook(
        dir,
        tmp,
        { PATH: `${stubDir}:${process.env["PATH"] ?? ""}` },
        `(delete) ${zeroSha} refs/heads/gone ${"b".repeat(40)}\n`,
      );

      expect(exitCode).toBe(0);
      expect(output).not.toContain("gitleaks found secrets");
    });

    test("missing origin/main warns instead of failing", () => {
      const dir = join(tmp, "repo");
      writeStandaloneRepo(dir);
      const stubDir = join(tmp, "stub-bin");
      mkdirSync(stubDir);
      writeExecutable(join(stubDir, "gitleaks"), "#!/usr/bin/env sh\nexit 1\n");

      const { output, exitCode } = runHook(dir, tmp, {
        PATH: `${stubDir}:${process.env["PATH"] ?? ""}`,
      });

      expect(exitCode).toBe(0);
      expect(output).toContain("origin/main not found — secret scan skipped");
    });
  });
});
