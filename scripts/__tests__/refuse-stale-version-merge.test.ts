import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "bun:test";

const SCRIPT_PATH = fileURLToPath(new URL("../refuse-stale-version-merge.sh", import.meta.url));

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

function git(cwd: string, args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: GIT_ENV, stdout: "pipe", stderr: "pipe" });
  if (!result.success) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
}

function writeFile(dir: string, relPath: string, content: string) {
  const fullPath = join(dir, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
}

function commitAll(repo: string, message: string): void {
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", message]);
}

function runGuard(cwd: string): { exitCode: number; output: string } {
  const result = Bun.spawnSync(["bash", SCRIPT_PATH], { cwd, env: GIT_ENV, stdout: "pipe", stderr: "pipe" });
  return { exitCode: result.exitCode ?? -1, output: result.stdout.toString().trim() };
}

const CHANGESET = '---\n"pkg": patch\n---\nx\n';
const TAG_PREFIX = "@cosmicdrift/kumiko-framework@";

function writeVersion(repo: string, version: string): void {
  writeFile(repo, "version.txt", `${version}\n`);
  writeFile(repo, "packages/framework/package.json", JSON.stringify({ name: "@cosmicdrift/kumiko-framework", version }));
}

// The guard asks origin for the release tag of the version it is about to publish.
function addOrigin(repo: string): string {
  const origin = mkdtempSync(join(tmpdir(), "refuse-stale-version-merge-origin-"));
  tempDirs.push(origin);
  git(origin, ["init", "-q", "--bare", "-b", "main", "."]);
  git(repo, ["remote", "add", "origin", origin]);
  return origin;
}

// main carries changeset x.md; the release branch consumes it in a "chore: version packages" commit.
function buildRepoWithReleaseBranch(): string {
  const repo = mkdtempSync(join(tmpdir(), "refuse-stale-version-merge-"));
  tempDirs.push(repo);
  git(repo, ["init", "-q", "-b", "main", "."]);
  writeVersion(repo, "0.1.0");
  writeFile(repo, ".changeset/README.md", "readme\n");
  writeFile(repo, ".changeset/x.md", CHANGESET);
  commitAll(repo, "main with changeset x");
  git(repo, ["checkout", "-q", "-b", "changeset-release/main"]);
  writeVersion(repo, "0.2.0");
  git(repo, ["rm", "-q", ".changeset/x.md"]);
  commitAll(repo, "chore: version packages");
  git(repo, ["checkout", "-q", "main"]);
  addOrigin(repo);
  return repo;
}

function mergeReleaseBranch(repo: string): void {
  git(repo, ["merge", "-q", "--no-ff", "-m", "Merge pull request #1 from Org/changeset-release/main", "changeset-release/main"]);
}

describe("refuse-stale-version-merge.sh", () => {
  test("accepts a fresh Version PR merged as a merge commit", () => {
    const repo = buildRepoWithReleaseBranch();
    mergeReleaseBranch(repo);
    expect(runGuard(repo).exitCode).toBe(0);
  });

  test("refuses a Version PR merge commit whose tip was built before main moved on", () => {
    const repo = buildRepoWithReleaseBranch();
    writeFile(repo, ".changeset/y.md", CHANGESET);
    commitAll(repo, "changeset y landed after the version commit");
    mergeReleaseBranch(repo);

    const result = runGuard(repo);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("not based on the current main HEAD");
  });

  test("refuses a Version PR merge commit whose fresh tip left a changeset unconsumed", () => {
    const repo = buildRepoWithReleaseBranch();
    git(repo, ["checkout", "-q", "changeset-release/main"]);
    git(repo, ["merge", "-q", "main"]);
    git(repo, ["checkout", "-q", "main"]);
    writeFile(repo, ".changeset/y.md", CHANGESET);
    commitAll(repo, "changeset y");
    git(repo, ["checkout", "-q", "changeset-release/main"]);
    git(repo, ["merge", "-q", "main"]);
    git(repo, ["checkout", "-q", "main"]);
    mergeReleaseBranch(repo);

    const result = runGuard(repo);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(".changeset/y.md");
  });

  test("refuses a stale squash-merged Version PR", () => {
    const repo = buildRepoWithReleaseBranch();
    git(repo, ["checkout", "-q", "-b", "stale-squash", "main"]);
    writeVersion(repo, "0.2.0");
    commitAll(repo, "chore: version packages (#2)");
    expect(runGuard(repo).exitCode).toBe(1);
  });

  test("refuses a version that origin already tags on another commit", () => {
    const repo = buildRepoWithReleaseBranch();
    git(repo, ["tag", `${TAG_PREFIX}0.2.0`, "changeset-release/main~1"]);
    git(repo, ["push", "-q", "origin", `refs/tags/${TAG_PREFIX}0.2.0`]);
    mergeReleaseBranch(repo);

    const result = runGuard(repo);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("is already tagged on");
    expect(result.output).toContain("docs/runbooks/hotfix-release.md");
  });

  test("refuses when the tag on origin is annotated and peels to another commit", () => {
    const repo = buildRepoWithReleaseBranch();
    git(repo, ["tag", "-a", "-m", "release", `${TAG_PREFIX}0.2.0`, "changeset-release/main~1"]);
    git(repo, ["push", "-q", "origin", `refs/tags/${TAG_PREFIX}0.2.0`]);
    mergeReleaseBranch(repo);

    expect(runGuard(repo).output).toContain("is already tagged on");
  });

  test("a re-run on the commit that carries the tag stays possible, lightweight and annotated", () => {
    for (const annotated of [false, true]) {
      const repo = buildRepoWithReleaseBranch();
      mergeReleaseBranch(repo);
      git(repo, annotated ? ["tag", "-a", "-m", "release", `${TAG_PREFIX}0.2.0`] : ["tag", `${TAG_PREFIX}0.2.0`]);
      git(repo, ["push", "-q", "origin", `refs/tags/${TAG_PREFIX}0.2.0`]);

      expect(runGuard(repo).exitCode).toBe(0);
    }
  });

  test("an unreachable origin aborts instead of publishing blind", () => {
    const repo = buildRepoWithReleaseBranch();
    git(repo, ["remote", "set-url", "origin", join(repo, "does-not-exist")]);
    mergeReleaseBranch(repo);

    const result = runGuard(repo);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("Could not look up the tag");
  });

  test("passes through a commit that is not a version merge", () => {
    const repo = buildRepoWithReleaseBranch();
    writeFile(repo, "other.txt", "x\n");
    commitAll(repo, "feat: ordinary change");
    const result = runGuard(repo);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("not a version commit");
  });
});
