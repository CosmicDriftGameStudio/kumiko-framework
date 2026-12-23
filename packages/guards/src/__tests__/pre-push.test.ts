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

// Runs the checked-in script at its package path, so a missing executable bit fails here
// like it would in a real hook. A git hook's own GIT_* env would override `cwd` in child
// processes, so every spawn strips it and pins GIT_CEILING_DIRECTORIES to the fixture tree.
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
  // The hook sets these itself; inherited ones would break the "must be unset" assertions.
  KUMIKO_CHECK_WT,
  KUMIKO_CHECK_WT_OWNER,
  KUMIKO_CLI_SCOPE,
  KUMIKO_PUSH_REPO_ROOT,
  KUMIKO_PUSH_PARENT_DIR,
  PRE_PUSH_SKIP,
  ...INHERITED_ENV
} = process.env;

const SYSTEM_PATH = process.env["PATH"] ?? "";
const ZERO_SHA = "0".repeat(40);
const PUSHED_SHA = "a".repeat(40);
const PUSH_STDIN = `refs/heads/x ${PUSHED_SHA} refs/heads/x ${ZERO_SHA}\n`;

let fixtureRoot = "";
let templateRepoDir = "";
let tmp = "";
let writeExecutable: (path: string, content: string) => void = () => {
  throw new Error("fixtures not initialised");
};

function fixtureEnv(ceilingDir: string): Record<string, string> {
  return {
    ...INHERITED_ENV,
    GIT_CEILING_DIRECTORIES: ceilingDir,
    GIT_CONFIG_GLOBAL: "/dev/null",
  } as Record<string, string>;
}

function git(args: string[], cwd: string, ceilingDir = tmp): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: fixtureEnv(ceilingDir) });
  if (!result.success) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
}

const gitCommonDirOf = (cwd: string): string =>
  git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd);

function run(argv: string[], cwd: string, env: Record<string, string> = {}, stdin?: string) {
  const result = Bun.spawnSync(argv, {
    cwd,
    env: { ...fixtureEnv(tmp), ...env },
    ...(stdin === undefined ? {} : { stdin: Buffer.from(stdin) }),
  });
  return {
    output: result.stdout.toString() + result.stderr.toString(),
    exitCode: result.exitCode ?? 1,
  };
}

const runHook = (cwd: string, env: Record<string, string> = {}, stdin?: string) =>
  run([HOOK_PATH], cwd, env, stdin);

beforeAll(() => {
  fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), "kumiko-pre-push-fixtures-")));
  writeExecutable = createExecutablePool(join(fixtureRoot, "executables"));
  templateRepoDir = join(fixtureRoot, "template-repo");
  mkdirSync(templateRepoDir);
  git(["init", "-q", "."], templateRepoDir, fixtureRoot);
  // Detached auto-maintenance would write .git/objects/maintenance.lock while the template is copied.
  const config = ["user.email=test@example.com", "user.name=test", "maintenance.auto=false"];
  git(
    [...config.flatMap((entry) => ["-c", entry]), "commit", "-q", "--allow-empty", "-m", "init"],
    templateRepoDir,
    fixtureRoot,
  );
});

afterAll(() => {
  rmSync(fixtureRoot, { recursive: true, force: true });
});

// Copying a committed template avoids two git spawns per test.
const initGitRepo = (dir: string): void => cpSync(templateRepoDir, dir, { recursive: true });

function write(dir: string, relPath: string, content: string): string {
  const path = join(dir, relPath);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
  return path;
}

function writeScript(dir: string, relPath: string, content: string): string {
  const path = join(dir, relPath);
  mkdirSync(join(path, ".."), { recursive: true });
  writeExecutable(path, content);
  return path;
}

// Tracked means "in the index" — no commit needed for `git ls-files --error-unmatch` to see it.
function writeTracked(dir: string, relPath: string, content: string): void {
  writeScript(dir, relPath, content);
  git(["add", relPath], dir);
}

const read = (dir: string, file: string): string => readFileSync(join(dir, file), "utf-8");
const lines = (dir: string, file: string): string[] => read(dir, file).trim().split("\n");
const exists = (dir: string, file: string): boolean => existsSync(join(dir, file));
const count = (text: string, marker: RegExp): number => text.match(marker)?.length ?? 0;

const sh = (...body: string[]): string => ["#!/usr/bin/env sh", ...body, ""].join("\n");
const echoEnv = (prefix: string, name: string): string =>
  `echo "${prefix}_${name}=\${${name}-<unset>}"`;

// Hooks run with the repo root as cwd; logging there keeps the script content
// identical across tests so the executable can be shared.
const HOOK_LOG_NAME = "hook-order.log";
const logToHookLog = (marker: string): string => `echo "${marker}" >> "$PWD/${HOOK_LOG_NAME}"`;

const EXTRA_SCRIPT = sh(
  logToHookLog("EXTRA_RAN"),
  'echo "EXTRA_ARGS=$*"',
  echoEnv("EXTRA", "KUMIKO_PUSH_REPO_ROOT"),
  echoEnv("EXTRA", "KUMIKO_PUSH_PARENT_DIR"),
  echoEnv("EXTRA", "GIT_DIR"),
);
const CHECK_WT_SCRIPT = sh(logToHookLog("CHECKWT_RAN"), "exit 0");

const FIXTURE_TEST_SCRIPT = sh(
  "echo MARKER_A > marker-a.txt",
  echoEnv("TEST", "KUMIKO_PUSH_REPO_ROOT"),
  echoEnv("TEST", "KUMIKO_PUSH_PARENT_DIR"),
  echoEnv("TEST", "GIT_DIR"),
);

const KUMIKO_STUB = [
  'console.log("MAIN_CHECK_RAN");',
  'console.log("MAIN_ARGV=" + process.argv.slice(2).join(","));',
  ...["KUMIKO_CLI_SCOPE", "KUMIKO_PUSH_REPO_ROOT", "KUMIKO_PUSH_PARENT_DIR", "GIT_DIR"].map(
    (name) => `console.log("MAIN_${name}=" + (process.env.${name} ?? "<unset>"));`,
  ),
  "",
].join("\n");

const STANDALONE_PACKAGE = { name: "standalone", scripts: { test: "sh fixture-test.sh" } };

function standaloneRepo(): string {
  const dir = join(tmp, "standalone");
  initGitRepo(dir);
  write(dir, "package.json", JSON.stringify(STANDALONE_PACKAGE));
  writeExecutable(join(dir, "fixture-test.sh"), FIXTURE_TEST_SCRIPT);
  write(
    dir,
    "x.test.ts",
    'import { writeFileSync } from "node:fs";\nwriteFileSync("marker-b.txt", "B");\n',
  );
  return dir;
}

function standaloneRepoWithExtra(extra = EXTRA_SCRIPT): string {
  const dir = standaloneRepo();
  writeTracked(dir, "scripts/pre-push-extra.sh", extra);
  return dir;
}

function parentWorkspace(): { parentDir: string; repoDir: string } {
  const parentDir = join(tmp, "parent");
  write(parentDir, "package.json", JSON.stringify({ name: "cosmicdriftgamestudio" }));
  const repoDir = join(parentDir, "kumiko-framework");
  write(repoDir, "bin/kumiko.ts", KUMIKO_STUB);
  initGitRepo(repoDir);
  return { parentDir, repoDir };
}

function addWorktree(name = "fw-3152"): string {
  const { parentDir, repoDir } = parentWorkspace();
  const worktreeDir = join(parentDir, ".wt", name);
  git(["worktree", "add", "-q", "-b", "test-branch", worktreeDir], repoDir);
  return worktreeDir;
}

function installedWorktree(scripts: Record<string, string>, checkWt?: string): string {
  const worktreeDir = addWorktree();
  if (checkWt !== undefined) writeTracked(worktreeDir, "scripts/check-wt.sh", checkWt);
  write(worktreeDir, "package.json", JSON.stringify({ scripts }));
  mkdirSync(join(worktreeDir, "node_modules"), { recursive: true });
  return worktreeDir;
}

function stubGitleaks(...body: string[]): { PATH: string } {
  const stubDir = join(tmp, "stub-bin");
  writeScript(stubDir, "gitleaks", sh(...body));
  return { PATH: `${stubDir}:${SYSTEM_PATH}` };
}

// Each script writes a marker file in the cwd it ran with, so tests can
// confirm the worktree branch ran these in the worktree itself.
const WORKTREE_MARKER_SCRIPTS = {
  typecheck: "echo MARKER_TYPECHECK > marker-typecheck.txt",
  lint: "echo MARKER_LINT > marker-lint.txt",
  test: "echo MARKER_TEST > marker-test.txt",
  "test:dom": "echo MARKER_TESTDOM > marker-testdom.txt",
};
const TEST_ONLY = { test: WORKTREE_MARKER_SCRIPTS.test };

const CI_GUARD_CALLS = [
  "checks",
  "comment-lang --touched --base=origin/main",
  "guards",
  "public-exports-changelog --base=origin/main",
];
const UNRESOLVABLE_GUARDS = "FATAL: kumiko-guards: not resolvable in worktree/parent";
const GUARDS_SKIPPED = "kumiko-guards: not a dependency of this repo, skipped";
const GUARDS_DEPENDENCY = { "@cosmicdrift/kumiko-guards": "1.0.0" };

// Guard steps run in parallel lanes, so their log order is not fixed.
const sortedLines = (dir: string, file: string): string[] => lines(dir, file).sort();

function writeFakeGuardBin(dir: string, exitCode: number): void {
  writeScript(
    dir,
    "node_modules/.bin/kumiko-guards",
    sh('echo "$*" >> "$PWD/kumiko-guards.log"', `exit ${exitCode}`),
  );
}

describe("kumiko-pre-push", () => {
  beforeEach(() => {
    // realpathSync: macOS resolves TMPDIR through /var -> /private/var, and git's
    // --git-common-dir output is already resolved, so startsWith() would fail otherwise.
    tmp = realpathSync(mkdtempSync(join(tmpdir(), "kumiko-pre-push-")));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  describe("parent-workspace detection", () => {
    test("worktree under .wt/<name> without check-wt.sh runs its own scripts", () => {
      const worktreeDir = addWorktree("fw-3152");
      expect(gitCommonDirOf(worktreeDir)).toStartWith(tmp);
      write(worktreeDir, "package.json", JSON.stringify({ scripts: WORKTREE_MARKER_SCRIPTS }));
      mkdirSync(join(worktreeDir, "node_modules"), { recursive: true });

      const { output, exitCode } = runHook(worktreeDir);

      expect(output).toContain("worktree without scripts/check-wt.sh");
      expect(output).not.toContain("MAIN_CHECK_RAN");
      expect(output).not.toContain("bun check (scoped:");
      expect(output).not.toContain("scoped: fw-3152");
      const markers = ["typecheck", "lint", "test", "testdom"];
      expect(markers.map((name) => read(worktreeDir, `marker-${name}.txt`).trim())).toEqual([
        "MARKER_TYPECHECK",
        "MARKER_LINT",
        "MARKER_TEST",
        "MARKER_TESTDOM",
      ]);
      expect(exitCode).toBe(0);
    });

    test("regular checkout one level under the parent still takes the parent branch", () => {
      const { output, exitCode } = runHook(parentWorkspace().repoDir);

      expect(output).toContain("bun check (scoped: kumiko-framework)");
      expect(output).toContain("MAIN_KUMIKO_CLI_SCOPE=kumiko-framework");
      expect(exitCode).toBe(0);
    });

    test("PRE_PUSH_SKIP=1 is no bypass: the main check still runs", () => {
      const { output, exitCode } = runHook(parentWorkspace().repoDir, { PRE_PUSH_SKIP: "1" });

      expect(output).not.toContain("hook skipped");
      expect(output).toContain("MAIN_CHECK_RAN");
      expect(exitCode).toBe(0);
    });

    test("standalone clone without the studio ancestor runs the package.json test script", () => {
      const dir = standaloneRepo();

      const { output, exitCode } = runHook(dir);

      expect(output).toContain("bun run test (standalone)");
      expect(read(dir, "marker-a.txt")).toContain("MARKER_A");
      expect(exitCode).toBe(0);
    });
  });

  describe("standalone runs the package.json test script, not a bare bun test", () => {
    test("the script's marker A is written, a stray *.test.ts's marker B is not", () => {
      const dir = standaloneRepo();

      expect(runHook(dir).exitCode).toBe(0);
      expect(Bun.file(join(dir, "marker-a.txt")).size).toBeGreaterThan(0);
      expect(exists(dir, "marker-b.txt")).toBe(false);
    });
  });

  describe("standalone clone runs the guards when the repo declares them", () => {
    function repoDeclaringGuards(guardsExitCode?: number): string {
      const dir = standaloneRepo();
      const manifest = { ...STANDALONE_PACKAGE, devDependencies: GUARDS_DEPENDENCY };
      write(dir, "package.json", JSON.stringify(manifest));
      if (guardsExitCode !== undefined) writeFakeGuardBin(dir, guardsExitCode);
      return dir;
    }

    test("guards and checks run after the tests", () => {
      const dir = repoDeclaringGuards(0);

      expect(runHook(dir).exitCode).toBe(0);
      expect(read(dir, "marker-a.txt")).toContain("MARKER_A");
      expect(sortedLines(dir, "kumiko-guards.log")).toEqual(["checks", "guards"]);
    });

    test.each<[string, number | undefined, string]>([
      ["a failing guard", 1, "[pre-push] guard check failed:"],
      ["a declared but unresolvable guards bin", undefined, UNRESOLVABLE_GUARDS],
    ])("%s refuses the push", (_name, guardsExitCode, message) => {
      const { output, exitCode } = runHook(repoDeclaringGuards(guardsExitCode));

      expect(exitCode).toBe(1);
      expect(output).toContain(message);
    });

    test("a repo without the guards dependency skips them", () => {
      const { output, exitCode } = runHook(standaloneRepo());

      expect(exitCode).toBe(0);
      expect(output).toContain(GUARDS_SKIPPED);
    });
  });

  describe("standalone clone without a usable test script refuses the push", () => {
    test.each<[string, Record<string, string>]>([
      [
        "package.json without scripts.test",
        { "package.json": JSON.stringify({ name: "x", scripts: { lint: "true" } }) },
      ],
      ["no package.json at all", {}],
    ])("%s", (_name, files) => {
      const dir = join(tmp, "standalone-no-test");
      initGitRepo(dir);
      for (const [file, content] of Object.entries(files)) write(dir, file, content);

      const { output, exitCode } = runHook(dir);

      expect(exitCode).not.toBe(0);
      expect(output).toContain('without a package.json "test" script');
      expect(output).not.toContain("was not found");
      expect(output).not.toContain("Script not found");
    });

    test("a throwing top-level bunfig preload does not fake a missing test script", () => {
      const dir = standaloneRepo();
      write(dir, "bunfig.toml", 'preload = ["./boom.ts"]\n');
      write(dir, "boom.ts", 'throw new Error("boom");\n');

      const { output } = runHook(dir);

      expect(output).not.toContain('without a package.json "test" script');
      expect(read(dir, "marker-a.txt")).toContain("MARKER_A");
    });
  });

  describe("worktree install check", () => {
    const INSTALL_HINT = "worktree not installed: run 'bun install --frozen-lockfile'";

    function uninstalledWorktree(): string {
      const worktreeDir = addWorktree("fw-4284");
      write(worktreeDir, "package.json", JSON.stringify({ scripts: WORKTREE_MARKER_SCRIPTS }));
      return worktreeDir;
    }

    test("worktree without node_modules aborts before any check runs", () => {
      const worktreeDir = uninstalledWorktree();

      const { output, exitCode } = runHook(worktreeDir);

      expect(exitCode).toBe(1);
      expect(output).toContain(`${INSTALL_HINT} in ${worktreeDir}`);
      expect(exists(worktreeDir, "marker-typecheck.txt")).toBe(false);
      expect(exists(worktreeDir, "marker-test.txt")).toBe(false);
    });

    test("worktree with node_modules gets no install hint", () => {
      const worktreeDir = uninstalledWorktree();
      mkdirSync(join(worktreeDir, "node_modules"));

      const { output, exitCode } = runHook(worktreeDir);

      expect(output).not.toContain(INSTALL_HINT);
      expect(exitCode).toBe(0);
    });

    test("main checkout without node_modules is not aborted by this check", () => {
      const { repoDir } = parentWorkspace();
      write(repoDir, "package.json", JSON.stringify({ name: "kumiko-framework" }));

      const { output, exitCode } = runHook(repoDir);

      expect(output).not.toContain(INSTALL_HINT);
      expect(exitCode).toBe(0);
    });
  });

  describe("scripts/check-wt.sh", () => {
    test("untracked but executable check-wt.sh is not run", () => {
      const worktreeDir = addWorktree();
      writeScript(worktreeDir, "scripts/check-wt.sh", sh('echo "CHECKWT_RAN"', "exit 0"));

      const { output } = runHook(worktreeDir);

      expect(output).not.toContain("worktree detected");
      expect(output).not.toContain("CHECKWT_RAN");
      expect(output).toContain("worktree without scripts/check-wt.sh");
      expect(output).not.toContain("MAIN_CHECK_RAN");
    });
  });

  describe("re-entry from a wrapping check-wt.sh", () => {
    const wrappingCheckWt = (execPrefix: string): string =>
      sh(logToHookLog("CHECKWT_RAN"), `${execPrefix}"${HOOK_PATH}"`);
    const markedWorktree = (checkWt: string): string =>
      installedWorktree(WORKTREE_MARKER_SCRIPTS, checkWt);

    test.each<[string, string]>([
      ["execs", "exec "],
      ["spawns", ""],
    ])("a check-wt.sh that %s the hook is not re-entered", (_verb, execPrefix) => {
      const worktreeDir = markedWorktree(wrappingCheckWt(execPrefix));

      const { exitCode } = runHook(worktreeDir);

      expect(count(read(worktreeDir, HOOK_LOG_NAME), /CHECKWT_RAN/g)).toBe(1);
      expect(read(worktreeDir, "marker-typecheck.txt")).toContain("MARKER_TYPECHECK");
      expect(exitCode).toBe(0);
    });

    describe("pre-flight steps run once per push", () => {
      function worktreeWithPreflight(checkWt = wrappingCheckWt("exec ")) {
        const worktreeDir = markedWorktree(checkWt);
        writeTracked(worktreeDir, "scripts/pre-push-extra.sh", EXTRA_SCRIPT);
        git(["update-ref", "refs/remotes/origin/main", "HEAD"], worktreeDir);
        const stubEnv = stubGitleaks('echo "$*" >> "$PWD/gitleaks.log"', "exit 0");
        return { worktreeDir, stubEnv };
      }
      const scanOf = (head: string): string[] => [
        `git --no-banner --redact --log-opts=origin/main..${head} .`,
      ];

      test("a push through the wrapping check-wt.sh runs extra and secret scan once", () => {
        const { worktreeDir, stubEnv } = worktreeWithPreflight();

        const { output, exitCode } = runHook(worktreeDir, stubEnv, PUSH_STDIN);

        expect(exitCode).toBe(0);
        expect(output).toContain("re-entered from scripts/check-wt.sh");
        const log = read(worktreeDir, HOOK_LOG_NAME);
        expect(count(log, /EXTRA_RAN/g)).toBe(1);
        expect(count(log, /CHECKWT_RAN/g)).toBe(1);
        expect(lines(worktreeDir, "gitleaks.log")).toEqual(scanOf(PUSHED_SHA));
        expect(read(worktreeDir, "marker-test.txt")).toContain("MARKER_TEST");
      });

      test.each<[string, Record<string, string>]>([
        ["no nonce", {}],
        ["a wrong nonce", { KUMIKO_CHECK_WT_NONCE: "0123456789abcdef" }],
      ])("a live ancestor's owner pid with %s skips no pre-flight step", (_name, nonceEnv) => {
        const { worktreeDir, stubEnv } = worktreeWithPreflight(CHECK_WT_SCRIPT);
        const env = { ...stubEnv, KUMIKO_CHECK_WT_OWNER: String(process.pid), ...nonceEnv };

        const { output, exitCode } = runHook(worktreeDir, env, PUSH_STDIN);

        expect(exitCode).toBe(0);
        expect(output).not.toContain("re-entered from scripts/check-wt.sh");
        const log = read(worktreeDir, HOOK_LOG_NAME);
        expect(count(log, /EXTRA_RAN/g)).toBe(1);
        expect(count(log, /CHECKWT_RAN/g)).toBe(1);
        expect(exists(worktreeDir, "gitleaks.log")).toBe(true);
      });

      test("a matching nonce file does not make a non-check-wt ancestor an owner", () => {
        const { worktreeDir, stubEnv } = worktreeWithPreflight(CHECK_WT_SCRIPT);
        const nonce = "abcdef0123456789";
        write(gitCommonDirOf(worktreeDir), `kumiko-prepush-${process.pid}`, `${nonce}\n`);

        const { output } = runHook(worktreeDir, {
          ...stubEnv,
          KUMIKO_CHECK_WT_OWNER: String(process.pid),
          KUMIKO_CHECK_WT_NONCE: nonce,
        });

        expect(output).not.toContain("re-entered from scripts/check-wt.sh");
        expect(count(read(worktreeDir, HOOK_LOG_NAME), /EXTRA_RAN/g)).toBe(1);
      });

      test("a finished run's nonce file is swept by the next outer run", () => {
        const { worktreeDir, stubEnv } = worktreeWithPreflight(CHECK_WT_SCRIPT);
        const commonDir = gitCommonDirOf(worktreeDir);
        const stale = write(commonDir, "kumiko-prepush-999999999", "deadbeef\n");

        runHook(worktreeDir, stubEnv);

        expect(existsSync(stale)).toBe(false);
      });

      test("check-wt.sh run by hand still runs extra and the secret scan once", () => {
        const { worktreeDir, stubEnv } = worktreeWithPreflight();

        const checkWt = join(worktreeDir, "scripts", "check-wt.sh");
        const { exitCode } = run([checkWt], worktreeDir, stubEnv);

        expect(exitCode).toBe(0);
        expect(count(read(worktreeDir, HOOK_LOG_NAME), /EXTRA_RAN/g)).toBe(1);
        expect(lines(worktreeDir, "gitleaks.log")).toEqual(scanOf("HEAD"));
        expect(read(worktreeDir, "marker-test.txt")).toContain("MARKER_TEST");
      });
    });

    test("a freely exported KUMIKO_CHECK_WT does not skip the tracked check-wt.sh", () => {
      const worktreeDir = markedWorktree(CHECK_WT_SCRIPT);

      const env = { KUMIKO_CHECK_WT: "1", KUMIKO_CHECK_WT_OWNER: "1" };
      const { output, exitCode } = runHook(worktreeDir, env);

      expect(output).toContain("worktree detected");
      expect(read(worktreeDir, HOOK_LOG_NAME)).toContain("CHECKWT_RAN");
      expect(exitCode).toBe(0);
    });
  });

  describe("worktree without scripts/check-wt.sh runs package.json scripts", () => {
    function worktreeWithGuardBin(guardsExitCode = 0): string {
      const worktreeDir = installedWorktree(TEST_ONLY);
      writeFakeGuardBin(worktreeDir, guardsExitCode);
      return worktreeDir;
    }

    test("a failing script is reported, but later declared scripts still run", () => {
      const worktreeDir = installedWorktree({ typecheck: "exit 1", ...TEST_ONLY });

      const { output, exitCode } = runHook(worktreeDir);

      expect(exitCode).not.toBe(0);
      expect(output).toContain("[pre-push] worktree check failed: typecheck");
      expect(read(worktreeDir, "marker-test.txt")).toContain("MARKER_TEST");
    });

    test("undeclared optional scripts are skipped, only test runs", () => {
      const worktreeDir = installedWorktree(TEST_ONLY);

      const { output, exitCode } = runHook(worktreeDir);

      expect(exitCode).toBe(0);
      expect(output).toContain("typecheck: no script, skipped");
      expect(output).toContain("lint: no script, skipped");
      expect(output).toContain("test:dom: no script, skipped");
      expect(output).toContain("test:lib-coverage: no script, skipped");
      expect(read(worktreeDir, "marker-test.txt")).toContain("MARKER_TEST");
    });

    test("test:lib-coverage runs after test when declared", () => {
      const worktreeDir = installedWorktree({
        // The delay lets a parallel test:lib-coverage lane log first, so the order catches it.
        test: `sleep 0.3 && echo test >> ${HOOK_LOG_NAME}`,
        "test:lib-coverage": `echo test:lib-coverage >> ${HOOK_LOG_NAME}`,
      });

      expect(runHook(worktreeDir, { KUMIKO_PRE_PUSH_POOL: "4" }).exitCode).toBe(0);
      expect(lines(worktreeDir, HOOK_LOG_NAME)).toEqual(["test", "test:lib-coverage"]);
    });

    test("a worktree without a test script refuses the push", () => {
      const { output, exitCode } = runHook(installedWorktree({ lint: "true" }));

      expect(exitCode).not.toBe(0);
      expect(output).toContain('FATAL: worktree without a package.json "test" script');
      expect(output).not.toContain("MAIN_CHECK_RAN");
    });

    test("guard bins run with CI arguments when resolvable", () => {
      const worktreeDir = worktreeWithGuardBin();

      expect(runHook(worktreeDir).exitCode).toBe(0);
      expect(sortedLines(worktreeDir, "kumiko-guards.log")).toEqual(CI_GUARD_CALLS);
    });

    test("test:dom runs after test", () => {
      const worktreeDir = installedWorktree({
        typecheck: `echo typecheck >> ${HOOK_LOG_NAME}`,
        test: `echo test >> ${HOOK_LOG_NAME}`,
        "test:dom": `echo test:dom >> ${HOOK_LOG_NAME}`,
      });

      expect(runHook(worktreeDir, { KUMIKO_PRE_PUSH_POOL: "4" }).exitCode).toBe(0);
      const logged = lines(worktreeDir, HOOK_LOG_NAME);
      expect([...logged].sort()).toEqual(["test", "test:dom", "typecheck"]);
      expect(logged.indexOf("test")).toBeLessThan(logged.indexOf("test:dom"));
    });

    test("declared uiRoots add the UI guards, as in kumiko check", () => {
      const worktreeDir = worktreeWithGuardBin();
      write(worktreeDir, "kumiko.json", JSON.stringify({ uiRoots: ["src/web"] }));

      expect(runHook(worktreeDir).exitCode).toBe(0);
      const calls = [...CI_GUARD_CALLS, "ui"];
      expect(sortedLines(worktreeDir, "kumiko-guards.log")).toEqual(calls);
    });

    test("empty uiRoots skip the UI guards", () => {
      const worktreeDir = worktreeWithGuardBin();
      write(worktreeDir, "kumiko.json", JSON.stringify({ uiRoots: [] }));

      const { output } = runHook(worktreeDir);

      expect(output).toContain("ui: no uiRoots in kumiko.json, skipped");
      expect(read(worktreeDir, "kumiko-guards.log")).not.toContain("ui");
    });

    test("the kumiko-guards repo runs its checked-out cli.ts, not a node_modules bin", () => {
      const worktreeDir = worktreeWithGuardBin();
      const pkg = JSON.stringify({ name: "@cosmicdrift/kumiko-guards" });
      write(worktreeDir, "packages/guards/package.json", pkg);
      write(
        worktreeDir,
        "packages/guards/src/cli.ts",
        'import { appendFileSync } from "node:fs";\nappendFileSync("in-repo-cli.log", process.argv.slice(2).join(" ") + "\\n");\n',
      );

      expect(runHook(worktreeDir).exitCode).toBe(0);
      expect(sortedLines(worktreeDir, "in-repo-cli.log")).toEqual(CI_GUARD_CALLS);
      expect(exists(worktreeDir, "kumiko-guards.log")).toBe(false);
    });

    test("a failing guard bin refuses the push and is named in the failure line", () => {
      const worktreeDir = worktreeWithGuardBin(1);

      const { output, exitCode } = runHook(worktreeDir);

      expect(exitCode).toBe(1);
      expect(output).toContain("[pre-push] worktree check failed: guards checks comment-lang");
      expect(read(worktreeDir, "kumiko-guards.log")).toContain("comment-lang --touched");
    });

    test("a repo that declares the guards package but cannot resolve the bin refuses", () => {
      const worktreeDir = installedWorktree(TEST_ONLY);
      const manifest = { scripts: WORKTREE_MARKER_SCRIPTS, devDependencies: GUARDS_DEPENDENCY };
      write(worktreeDir, "package.json", JSON.stringify(manifest));

      const { output, exitCode } = runHook(worktreeDir);

      expect(exitCode).toBe(1);
      expect(output).toContain(UNRESOLVABLE_GUARDS);
    });

    test("a repo without the guards dependency skips the guards", () => {
      const { output, exitCode } = runHook(installedWorktree(TEST_ONLY));

      expect(exitCode).toBe(0);
      expect(output).toContain(GUARDS_SKIPPED);
    });
  });

  describe("scripts/pre-push-extra.sh", () => {
    test("untracked but executable extra is not run", () => {
      const dir = standaloneRepo();
      writeScript(dir, "scripts/pre-push-extra.sh", EXTRA_SCRIPT);

      const { output, exitCode } = runHook(dir);

      expect(output).not.toContain("EXTRA_RAN");
      expect(exitCode).toBe(0);
      expect(exists(dir, HOOK_LOG_NAME)).toBe(false);
    });

    test("tracked extra exiting non-zero aborts before the main check", () => {
      const dir = standaloneRepoWithExtra(sh('echo "EXTRA_FAIL_RAN"', "exit 1"));

      const { output, exitCode } = runHook(dir);

      expect(output).toContain("EXTRA_FAIL_RAN");
      expect(output).not.toContain("MARKER_A");
      expect(exitCode).not.toBe(0);
    });

    test("tracked extra runs before scripts/check-wt.sh in the worktree branch", () => {
      const worktreeDir = addWorktree();
      writeTracked(worktreeDir, "scripts/pre-push-extra.sh", EXTRA_SCRIPT);
      writeTracked(worktreeDir, "scripts/check-wt.sh", CHECK_WT_SCRIPT);

      expect(runHook(worktreeDir).exitCode).toBe(0);
      const log = read(worktreeDir, HOOK_LOG_NAME);
      expect(log.indexOf("EXTRA_RAN")).toBeGreaterThanOrEqual(0);
      expect(log.indexOf("CHECKWT_RAN")).toBeGreaterThan(log.indexOf("EXTRA_RAN"));
    });

    test("extra sees KUMIKO_PUSH_REPO_ROOT/PARENT_DIR, main check sees only REPO_ROOT", () => {
      const { parentDir, repoDir } = parentWorkspace();
      writeTracked(repoDir, "scripts/pre-push-extra.sh", EXTRA_SCRIPT);

      const { output } = runHook(repoDir);

      expect(output).toContain(`EXTRA_KUMIKO_PUSH_REPO_ROOT=${repoDir}`);
      expect(output).toContain(`EXTRA_KUMIKO_PUSH_PARENT_DIR=${parentDir}`);
      expect(output).toContain(`MAIN_KUMIKO_PUSH_REPO_ROOT=${repoDir}`);
      expect(output).toContain("MAIN_KUMIKO_PUSH_PARENT_DIR=<unset>");
    });

    test("standalone: extra sees an empty KUMIKO_PUSH_PARENT_DIR, test script none", () => {
      const dir = standaloneRepoWithExtra();

      const { output } = runHook(dir);

      expect(output).toContain(`EXTRA_KUMIKO_PUSH_REPO_ROOT=${dir}`);
      expect(output).toContain("EXTRA_KUMIKO_PUSH_PARENT_DIR=");
      expect(output).not.toContain("EXTRA_KUMIKO_PUSH_PARENT_DIR=<unset>");
      expect(output).toContain("TEST_KUMIKO_PUSH_PARENT_DIR=<unset>");
    });

    test("a GIT_DIR in the hook's environment does not leak into extra or the tests", () => {
      const dir = standaloneRepoWithExtra();

      const { output } = runHook(dir, { GIT_DIR: join(dir, ".git") });

      expect(output).toContain("EXTRA_GIT_DIR=<unset>");
      expect(output).toContain("TEST_GIT_DIR=<unset>");
    });

    test("extra receives the hook's positional arguments", () => {
      const dir = standaloneRepoWithExtra();

      const { output } = run([HOOK_PATH, "origin", "refs/heads/main"], dir);

      expect(output).toContain("EXTRA_ARGS=origin refs/heads/main");
    });
  });

  describe("upgrade-state guard", () => {
    const RUNNING = ".kumiko/upgrade-state.json present — running upgrade-state guard";

    function repoWithMarker(): string {
      const dir = standaloneRepo();
      write(dir, ".kumiko/upgrade-state.json", JSON.stringify({ version: "1.0.0" }));
      return dir;
    }
    // The guard's resolveRepoRoots() needs a derivable src/ layout, or it treats the
    // fixture as "not a checkout" and skips without checking.
    function checkableRepoWithMarker(): string {
      const dir = repoWithMarker();
      mkdirSync(join(dir, "src"), { recursive: true });
      return dir;
    }

    test("no marker — guard is not run, main check still runs", () => {
      const { output, exitCode } = runHook(standaloneRepo());

      expect(output).not.toContain("upgrade-state guard");
      expect(output).toContain("bun run test (standalone)");
      expect(exitCode).toBe(0);
    });

    test("marker present, guard fails (no kumiko-upgrade bin) — push refused early", () => {
      const { output, exitCode } = runHook(checkableRepoWithMarker());

      expect(output).toContain(RUNNING);
      expect(output).toContain("upgrade-state guard failed — refusing push");
      expect(output).not.toContain("bun run test (standalone)");
      expect(output).not.toContain("MARKER_A");
      expect(exitCode).not.toBe(0);
    });

    test("guard-upgrade-state.ts missing next to the script location fails closed", () => {
      const dir = repoWithMarker();
      const hook = readFileSync(HOOK_PATH, "utf-8");
      const copyPath = writeScript(join(tmp, "hook-copy"), "pre-push.sh", hook);

      const { output, exitCode } = run([copyPath], dir);

      expect(exitCode).not.toBe(0);
      expect(output).toContain(
        "FATAL: guard-upgrade-state.ts not found next to resolved script location",
      );
    });

    test("a symlinked hook still resolves guard-upgrade-state.ts next to the real script", () => {
      const dir = checkableRepoWithMarker();
      const symlinkPath = join(tmp, "bin-symlink", "kumiko-pre-push");
      mkdirSync(join(symlinkPath, ".."), { recursive: true });
      symlinkSync(HOOK_PATH, symlinkPath);

      const { output, exitCode } = run([symlinkPath], dir);

      expect(output).not.toContain("FATAL: guard-upgrade-state.ts not found");
      expect(output).toContain(RUNNING);
      expect(exitCode).not.toBe(0);
    });
  });

  describe("gitleaks secret scan", () => {
    // A dev machine may have gitleaks on PATH: replace each PATH dir that has it
    // by a symlink mirror without it, so the other tools there (git, bun) stay reachable.
    function pathWithoutGitleaks(): string {
      return SYSTEM_PATH.split(":")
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

    function repoWithOriginMain(): string {
      const dir = standaloneRepo();
      git(["update-ref", "refs/remotes/origin/main", "HEAD"], dir);
      return dir;
    }

    test("missing binary warns and lets the push through", () => {
      const dir = repoWithOriginMain();

      const { output, exitCode } = runHook(dir, { PATH: pathWithoutGitleaks() });

      expect(exitCode).toBe(0);
      expect(output).toContain(
        "gitleaks not installed — secret scan skipped. Install: brew install gitleaks",
      );
    });

    test("a finding from gitleaks blocks the push before the main check", () => {
      const dir = repoWithOriginMain();

      const env = stubGitleaks('echo "GITLEAKS_ARGS=$*"', "exit 1");
      const { output, exitCode } = runHook(dir, env);

      expect(exitCode).toBe(1);
      expect(output).toContain(
        "GITLEAKS_ARGS=git --no-banner --redact --log-opts=origin/main..HEAD .",
      );
      expect(output).toContain("gitleaks found secrets — refusing push");
      expect(output).not.toContain("bun run test (standalone)");
    });

    test("scans the pushed shas from stdin, skips deletes", () => {
      const dir = repoWithOriginMain();
      const env = stubGitleaks('echo "GITLEAKS_ARGS=$*"', "exit 0");
      const deletion = `(delete) ${ZERO_SHA} refs/heads/gone ${PUSHED_SHA}\n`;

      const { output, exitCode } = runHook(dir, env, PUSH_STDIN + deletion);

      expect(exitCode).toBe(0);
      expect(output).toContain(`--log-opts=origin/main..${PUSHED_SHA} .`);
      expect(output).not.toContain("origin/main..HEAD");
      expect(count(output, /GITLEAKS_ARGS=/g)).toBe(1);
    });

    test("a delete-only push runs no secret scan", () => {
      const dir = repoWithOriginMain();
      const deletion = `(delete) ${ZERO_SHA} refs/heads/gone ${"b".repeat(40)}\n`;

      const { output, exitCode } = runHook(dir, stubGitleaks("exit 1"), deletion);

      expect(exitCode).toBe(0);
      expect(output).not.toContain("gitleaks found secrets");
    });

    test("missing origin/main warns instead of failing", () => {
      const dir = standaloneRepo();

      const { output, exitCode } = runHook(dir, stubGitleaks("exit 1"));

      expect(exitCode).toBe(0);
      expect(output).toContain("origin/main not found — secret scan skipped");
    });
  });
});
