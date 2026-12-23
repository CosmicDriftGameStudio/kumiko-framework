import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitEnv } from "@cosmicdrift/kumiko-guards";
import {
  carryBackReleaseVersion,
  findChangelogViolations,
  findChangesetViolations,
  findPrivateRepoReferences,
  isReleaseBranch,
  isTextOnlyChangesEdit,
} from "./guard-changes-json";

// Fixture git spawns get gitEnv() (never inherited GIT_DIR/GIT_WORK_TREE) plus
// GIT_CEILING_DIRECTORIES/GIT_CONFIG_GLOBAL pinned to the fixture tree, so a
// run triggered by this very repo's pre-push hook can never touch the real
// repo even if a fixture command itself is spawned with a leaked env.
function fixtureGitEnv(ceilingDir: string): Record<string, string> {
  return {
    ...gitEnv(),
    GIT_CEILING_DIRECTORIES: ceilingDir,
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
}

function runGit(ceilingDir: string, args: string[], cwd: string = ceilingDir): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: fixtureGitEnv(ceilingDir), stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
}

function commitAll(root: string, message: string): void {
  runGit(root, ["add", "."]);
  runGit(root, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", message]);
}

function initWithOriginMain(root: string): void {
  runGit(root, ["init", "-q"]);
  commitAll(root, "base");
  runGit(root, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
}

const createdRoots: string[] = [];

afterEach(() => {
  for (const root of createdRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeTempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  createdRoots.push(root);
  return root;
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2));
}

function buildFixtureRoot(features: readonly [relDir: string, entries: unknown][]): string {
  const root = makeTempRoot("changes-json-");
  for (const [relDir, entries] of features) {
    const dir = join(root, "packages", relDir, "src");
    mkdirSync(dir, { recursive: true });
    writeJson(join(dir, "changes.json"), entries);
  }
  return root;
}

function featureRoot(entries: unknown[]): string {
  return buildFixtureRoot([["some-feature", entries]]);
}

function changelogViolations(entries: unknown[]) {
  return findChangelogViolations(featureRoot(entries), []);
}

function mentions(violations: readonly { detail: string }[], text: string): boolean {
  return violations.some((v) => v.detail.includes(text));
}

describe("findChangelogViolations", () => {
  it("passes a clean fixture: descending order, breaking with migration", () => {
    const violations = changelogViolations([
      { version: "0.2.0", type: "breaking", title: "removed the old thing", migration: "use the new thing instead" },
      { version: "0.1.0", type: "improvement", title: "added the old thing" },
    ]);

    expect(violations).toEqual([]);
  });

  it("flags entries that are not newest-version-first", () => {
    const violations = changelogViolations([
      { version: "0.1.0", type: "fix", title: "first" },
      { version: "0.2.0", type: "fix", title: "second" },
    ]);

    expect(violations.length).toBe(1);
    expect(violations[0].detail).toContain("newest-version-first");
  });

  it("allows equal versions back to back", () => {
    const violations = changelogViolations([
      { version: "0.1.0", type: "fix", title: "first" },
      { version: "0.1.0", type: "improvement", title: "second" },
    ]);

    expect(mentions(violations, "newest-version-first")).toBe(false);
  });

  it("flags an entry silently dropped by parseFeatureChangelog for an invalid type", () => {
    const violations = changelogViolations([{ version: "0.1.0", type: "breakign", title: "typo type" }]);

    expect(mentions(violations, "silently dropped")).toBe(true);
  });

  it("pins the dropped entry's index in a file that also has valid entries", () => {
    const violations = changelogViolations([
      { version: "0.3.0", type: "fix", title: "valid newest" },
      { version: "0.2.0", type: "brokn", title: "invalid type in the middle" },
      { version: "0.1.0", type: "improvement", title: "valid oldest" },
    ]);

    const droppedViolations = violations.filter((v) => v.detail.includes("silently dropped"));
    expect(droppedViolations.length).toBe(1);
    expect(droppedViolations[0].detail).toContain("entry #1");
    expect(mentions(violations, "newest-version-first")).toBe(false);
  });

  it("flags a breaking entry missing migration", () => {
    const violations = changelogViolations([{ version: "0.1.0", type: "breaking", title: "no migration field" }]);

    expect(mentions(violations, "migration")).toBe(true);
  });

  it("flags a non-semver version and skips the sort check for that file", () => {
    const violations = changelogViolations([
      { version: "0.1", type: "fix", title: "not semver" },
      { version: "0.2.0", type: "fix", title: "valid semver but out of order" },
    ]);

    expect(mentions(violations, "semver")).toBe(true);
    expect(mentions(violations, "newest-version-first")).toBe(false);
  });

  it("flags invalid JSON", () => {
    const root = makeTempRoot("changes-json-");
    const dir = join(root, "packages", "some-feature", "src");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "changes.json"), "{ not json");

    expect(mentions(findChangelogViolations(root, []), "invalid JSON")).toBe(true);
  });

  it("flags a repo with no changes.json at all", () => {
    const violations = findChangelogViolations(makeTempRoot("changes-json-"), []);

    expect(violations.length).toBe(1);
    expect(violations[0].detail).toContain("no changes.json found");
  });

  it("flags a private repo path and a private repo link in any entry field", () => {
    const violations = changelogViolations([
      {
        version: "0.2.0",
        type: "breaking",
        title: "moved the thing",
        migration: "see kumiko-enterprise/packages/ai-agent/src/entity.ts",
      },
      {
        version: "0.1.0",
        type: "fix",
        title: "fixed the thing",
        detail: "tracked in https://github.com/CosmicDriftGameStudio/solon/issues/12",
      },
    ]);

    expect(violations.filter((v) => v.detail.includes("private repo"))).toHaveLength(2);
    expect(mentions(violations, 'entry #0 field "migration"')).toBe(true);
    expect(mentions(violations, 'entry #1 field "detail"')).toBe(true);
  });

  it("allows bare private repo names without a path or link", () => {
    const violations = changelogViolations([
      {
        version: "0.1.0",
        type: "breaking",
        title: "affects solon and kumiko-enterprise",
        migration: "Known consumers: solon, offlot-app and kumiko-enterprise's run-state projection.",
      },
    ]);

    expect(violations).toEqual([]);
  });

  it("passes the real repo", () => {
    expect(findChangelogViolations(join(import.meta.dir, ".."), [])).toEqual([]);
  });
});

describe("findPrivateRepoReferences", () => {
  it.each<[string, string[]]>([
    ["see infra/guards and solon/e2e/api.ts", ["infra/guards", "solon/e2e/api.ts"]],
    ["kumiko-platform docs/plans/rls-evaluation.md", ["kumiko-platform docs/plans/rls-evaluation.md"]],
    ["solon e2e/_helpers/api.ts", ["solon e2e/_helpers/api.ts"]],
    ["../infra/guards/x", ["infra/guards/x"]],
    ["./solon/docs", ["solon/docs"]],
    ["apps/solon/src", ["solon/src"]],
    ["website/src/x and offlot-web/src/y", ["website/src/x", "offlot-web/src/y"]],
    ["solon-web/src/app.tsx and publicstatus-web/src/x", ["solon-web/src/app.tsx", "publicstatus-web/src/x"]],
    ["github.com/CosmicDriftGameStudio/publicstatus-web/pull/1", ["github.com/CosmicDriftGameStudio/publicstatus-web/"]],
    ["github.com/CosmicDriftGameStudio/solon-web/pull/1", ["github.com/CosmicDriftGameStudio/solon-web/"]],
    ["github.com/CosmicDriftGameStudio/offlot-app/pull/3", ["github.com/CosmicDriftGameStudio/offlot-app/"]],
    // the newer private repos and the workspace link
    [
      "timeline-murder-web/src/x and space-conquest-status/README.md",
      ["timeline-murder-web/src/x", "space-conquest-status/README.md"],
    ],
    ["github.com/CosmicDriftGameStudio/workspace/pull/1", ["github.com/CosmicDriftGameStudio/workspace/"]],
  ])("finds the private repo references in %s", (text, references) => {
    expect(findPrivateRepoReferences(text)).toEqual(references);
  });

  // Ordinary prose containing a slash, bare names and public or look-alike names.
  it.each<[string]>([
    ["the public website / docs"],
    ["infra and/or apps"],
    ["affects solon and kumiko-enterprise"],
    ["moved from infra guards to the public package"],
    ["kumiko-framework/docs"],
    ["@cosmicdrift/kumiko-guards/infra"],
    ["@cosmicdrift/solon-x/src"],
    ["workspace/docs and the workspace"],
  ])("leaves %s alone", (text) => {
    expect(findPrivateRepoReferences(text)).toEqual([]);
  });
});

function makeChangesetRoot(): string {
  const root = makeTempRoot("changeset-guard-");
  mkdirSync(join(root, ".changeset"), { recursive: true });
  return root;
}

function addFrameworkPackage(root: string): void {
  mkdirSync(join(root, "packages", "framework"), { recursive: true });
  writeFileSync(
    join(root, "packages", "framework", "package.json"),
    JSON.stringify({ name: "@cosmicdrift/kumiko-framework" }),
  );
}

function writeChangeset(root: string, name: string, content: string): void {
  writeFileSync(join(root, ".changeset", name), content);
}

function writeEvent(path: string, headRepo: string): string {
  writeFileSync(path, JSON.stringify({ pull_request: { head: { repo: { full_name: headRepo } } } }));
  return path;
}

// A clone whose `main` is pushed to a bare origin next to it.
function makeRepo() {
  const root = makeTempRoot("changeset-guard-git-");
  const remote = join(root, "remote.git");
  const repo = join(root, "repo");
  const git = (args: string[], cwd: string = repo): string => runGit(root, args, cwd);
  mkdirSync(repo, { recursive: true });
  git(["init", "--bare", remote], root);
  git(["init", "-q", repo], root);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "test"]);
  writeFileSync(join(repo, "README.md"), "base\n");
  git(["add", "README.md"]);
  git(["commit", "-q", "-m", "base"]);
  git(["branch", "-M", "main"]);
  git(["remote", "add", "origin", remote]);
  git(["push", "-q", "-u", "origin", "main"]);
  return { root, remote, repo, git };
}

type Repo = ReturnType<typeof makeRepo>;

function commitChangeset({ repo, git }: Repo, name: string, content: string): void {
  mkdirSync(join(repo, ".changeset"), { recursive: true });
  writeChangeset(repo, name, content);
  git(["add", `.changeset/${name}`]);
  git(["commit", "-q", "-m", "changeset"]);
}

const MISSING_METADATA = { file: ".changeset/missing.md", detail: "missing kumiko-changes metadata block" };

describe("findChangesetViolations", () => {
  it("requires metadata on changed changesets", () => {
    const root = makeChangesetRoot();
    writeChangeset(root, "missing.md", "---\n\"pkg\": patch\n---\n\nPlain note.\n");

    const violations = findChangesetViolations(root, [".changeset/missing.md"]);

    expect(violations).toEqual([MISSING_METADATA]);
  });

  it("flags a private repo path in a changeset's kumiko-changes block", () => {
    const root = makeChangesetRoot();
    addFrameworkPackage(root);
    writeChangeset(
      root,
      "leak.md",
      '---\n"@cosmicdrift/kumiko-framework": patch\n---\n\nFix it\n\n<!-- kumiko-changes\nfeature: framework\ntype: fix\ntitle: Fix it\ndetail: Known case in solon/e2e/x.ts\n-->\n',
    );

    const violations = findChangesetViolations(root, [".changeset/leak.md"], {});

    expect(violations).toHaveLength(1);
    expect(violations[0]?.file).toBe(".changeset/leak.md");
    expect(violations[0]?.detail).toContain('field "detail" references a private repo (solon/e2e/x.ts)');
  });

  it("flags a feature that does not resolve and one missing from the frontmatter", () => {
    const root = makeChangesetRoot();
    addFrameworkPackage(root);
    const write = (name: string, pkg: string, feature: string): void =>
      writeChangeset(
        root,
        name,
        `---\n"${pkg}": patch\n---\n\nFix it\n\n<!-- kumiko-changes\nfeature: ${feature}\ntype: fix\ntitle: Fix it\n-->\n`,
      );
    write("typo.md", "@cosmicdrift/kumiko-framework", "framwork");
    write("other-package.md", "@cosmicdrift/kumiko-guards", "framework");
    write("ok.md", "@cosmicdrift/kumiko-framework", "framework");

    const violations = findChangesetViolations(
      root,
      [".changeset/typo.md", ".changeset/other-package.md", ".changeset/ok.md"],
      {},
    );

    expect(violations).toHaveLength(2);
    expect(violations[0]).toEqual({ file: ".changeset/typo.md", detail: 'unknown feature "framwork"' });
    expect(violations[1]?.file).toBe(".changeset/other-package.md");
    expect(violations[1]?.detail).toContain("missing from the changeset frontmatter");
  });

  describe("bump against entry type", () => {
    function bumpViolations(files: Record<string, { bump: string; types: readonly string[] }>) {
      const root = makeChangesetRoot();
      addFrameworkPackage(root);
      for (const [name, { bump, types }] of Object.entries(files)) {
        const blocks = types
          .map(
            (type, index) =>
              `<!-- kumiko-changes\nfeature: framework\ntype: ${type}\ntitle: Change ${index}\n${type === "breaking" ? "migration: Use the new call\naffects: all\n" : ""}-->\n`,
          )
          .join("\n");
        writeChangeset(root, name, `---\n"@cosmicdrift/kumiko-framework": ${bump}\n---\n\nChange\n\n${blocks}`);
      }
      return findChangesetViolations(root, Object.keys(files).map((name) => `.changeset/${name}`), {});
    }

    it("accepts minor with a breaking entry and patch for fixes and improvements", () => {
      const violations = bumpViolations({
        "break.md": { bump: "minor", types: ["improvement", "breaking"] },
        "fix.md": { bump: "patch", types: ["fix"] },
        "improve.md": { bump: "patch", types: ["improvement"] },
      });

      expect(violations).toEqual([]);
    });

    it("rejects minor without a breaking entry", () => {
      expect(bumpViolations({ "improve.md": { bump: "minor", types: ["improvement", "fix"] } })).toEqual([
        {
          file: ".changeset/improve.md",
          detail: "bump minor needs a breaking entry in the kumiko-changes block; fixes and improvements use patch",
        },
      ]);
    });

    it("rejects a breaking entry shipped as patch", () => {
      expect(bumpViolations({ "break.md": { bump: "patch", types: ["breaking"] } })).toEqual([
        {
          file: ".changeset/break.md",
          detail: "a breaking entry needs bump minor, patch would reach ^0.X.0 consumers without notice",
        },
      ]);
    });
  });

  it("rejects direct changes.json edits outside the release branch", () => {
    const violations = findChangesetViolations(makeChangesetRoot(), ["packages/framework/src/changes.json"], {});

    expect(violations).toEqual([
      {
        file: "packages/framework/src/changes.json",
        detail: "direct changes.json edits are forbidden; add structured metadata to a Changeset instead",
      },
    ]);
  });

  describe("text-only changes.json edits", () => {
    const file = "packages/some-feature/src/changes.json";
    const baseEntries = [
      { version: "0.2.0", type: "fix", title: "second", detail: "old text" },
      { version: "0.1.0", type: "breaking", title: "first", migration: "old migration" },
    ];
    const third = { version: "0.3.0", type: "fix", title: "third" };

    function buildRepoWithBase(entries: unknown[] = baseEntries): string {
      const root = featureRoot(entries);
      initWithOriginMain(root);
      return root;
    }

    function editEntries(root: string, entries: unknown): void {
      writeJson(join(root, file), entries);
    }

    it("allows rewriting string fields of existing entries", () => {
      const root = buildRepoWithBase();
      editEntries(root, [
        { version: "0.2.0", type: "fix", title: "second", detail: "new text" },
        { version: "0.1.0", type: "breaking", title: "first, shorter", migration: "new migration" },
      ]);

      expect(isTextOnlyChangesEdit(root, file)).toBe(true);
      expect(findChangesetViolations(root, [file], {})).toEqual([]);
    });

    it.each<[string, unknown[]]>([
      ["an added entry", [third, ...baseEntries]],
      ["a changed version", [{ ...baseEntries[0], version: "0.2.1" }, baseEntries[1]]],
    ])("rejects %s", (_case, entries) => {
      const root = buildRepoWithBase();
      editEntries(root, entries);

      expect(isTextOnlyChangesEdit(root, file)).toBe(false);
      expect(findChangesetViolations(root, [file], {})).toHaveLength(1);
    });

    describe("codemod field", () => {
      const withCodemod = (codemod: string) => ({ ...baseEntries[1], codemod, manualAfterCodemod: true });
      const gone = "scripts/codemod/gone.ts";

      it.each<[string, object | undefined, object | undefined, boolean]>([
        ["allows dropping a codemod whose script no longer exists, with its manualAfterCodemod",
          withCodemod(gone), baseEntries[1], true],
        ["rejects a changed codemod", { ...baseEntries[1], codemod: "a" }, { ...baseEntries[1], codemod: "b" }, false],
        ["rejects adding a codemod", baseEntries[1], { ...baseEntries[1], codemod: "scripts/codemod/new.ts" }, false],
        ["rejects dropping a dead codemod together with a changed version",
          withCodemod(gone), { ...baseEntries[1], version: "9.9.9" }, false],
        ["rejects dropping only manualAfterCodemod while the codemod stays",
          withCodemod(gone), { ...baseEntries[1], codemod: gone }, false],
      ])("%s", (_case, before, after, textOnly) => {
        const root = buildRepoWithBase([before]);
        editEntries(root, [after]);

        expect(isTextOnlyChangesEdit(root, file)).toBe(textOnly);
      });

      it("rejects dropping a codemod whose script still exists", () => {
        const root = buildRepoWithBase([withCodemod("scripts/codemod/live.ts")]);
        mkdirSync(join(root, "packages/feature-ast/src/scripts/codemod"), { recursive: true });
        writeFileSync(join(root, "packages/feature-ast/src", "scripts/codemod/live.ts"), "");
        editEntries(root, [baseEntries[1]]);

        expect(isTextOnlyChangesEdit(root, file)).toBe(false);
      });
    });

    const moved = "packages/renamed-feature/src/changes.json";

    function stagedMove(move: (root: string) => void): string {
      const root = buildRepoWithBase();
      mkdirSync(join(root, "packages/renamed-feature/src"), { recursive: true });
      move(root);
      runGit(root, ["add", "-A"]);
      return root;
    }

    it("allows moving a changes.json unchanged with its renamed feature folder", () => {
      const root = stagedMove((dir) => renameSync(join(dir, file), join(dir, moved)));

      expect(findChangesetViolations(root, [moved], {})).toEqual([]);
    });

    it("rejects a moved changes.json whose entries changed on the way", () => {
      const root = stagedMove((dir) => {
        rmSync(join(dir, file));
        writeJson(join(dir, moved), [third, ...baseEntries]);
      });

      expect(findChangesetViolations(root, [moved], {})).toHaveLength(1);
    });

    it("keeps the strict rule when origin/main is not available", () => {
      expect(isTextOnlyChangesEdit(featureRoot(baseEntries), file)).toBe(false);
    });
  });

  it("allows direct changes.json edits on a release push branch", () => {
    const releasePush = { GITHUB_EVENT_NAME: "push", GITHUB_REF_NAME: "changeset-release/main" };

    expect(isReleaseBranch(releasePush)).toBe(true);
    expect(findChangesetViolations(makeChangesetRoot(), ["packages/framework/src/changes.json"], releasePush)).toEqual([]);
  });

  it("trusts a changeset-release head ref only for same-repo pull requests", () => {
    const root = makeTempRoot("changeset-guard-");
    const eventFor = (headRepo: string) => writeEvent(join(root, `event-${headRepo.replace("/", "-")}.json`), headRepo);
    const pullRequestContext = (eventPath?: string) => ({
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_HEAD_REF: "changeset-release/main",
      GITHUB_REPOSITORY: "org/repo",
      GITHUB_EVENT_PATH: eventPath,
    });

    expect(isReleaseBranch(pullRequestContext(eventFor("org/repo")))).toBe(true);
    expect(isReleaseBranch(pullRequestContext(eventFor("attacker/repo")))).toBe(false);
    expect(isReleaseBranch(pullRequestContext(undefined))).toBe(false);
    expect(isReleaseBranch({ ...pullRequestContext(eventFor("org/repo")), GITHUB_EVENT_NAME: "workflow_dispatch" })).toBe(false);
  });

  it("ignores deleted changesets", () => {
    expect(findChangesetViolations(makeChangesetRoot(), [".changeset/deleted.md"], {})).toEqual([]);
  });

  it("reports a git diff failure instead of passing silently", () => {
    const violations = findChangesetViolations(makeChangesetRoot(), undefined, { GITHUB_BASE_SHA: "missing-base" });

    expect(violations).toHaveLength(1);
    expect(violations[0].file).toBe("git");
  });

  // A feature branch whose only commit adds a changeset without metadata.
  function branchWithBareNote(): Repo {
    const fixture = makeRepo();
    fixture.git(["switch", "-q", "-c", "feature"]);
    commitChangeset(fixture, "missing.md", "Plain note.\n");
    return fixture;
  }

  it("uses main as the push base when GITHUB_BASE_REF is empty", () => {
    const { repo } = branchWithBareNote();

    const violations = findChangesetViolations(repo, undefined, { GITHUB_BASE_REF: "", GITHUB_EVENT_NAME: "push" });

    expect(violations).toEqual([MISSING_METADATA]);
  });

  describe("diff base", () => {
    const pullRequestToMain = { GITHUB_BASE_REF: "main", GITHUB_EVENT_NAME: "pull_request" };

    function commitChangesJson({ repo, git }: Repo, message: string): void {
      mkdirSync(join(repo, "packages", "x"), { recursive: true });
      writeFileSync(join(repo, "packages", "x", "changes.json"), `${JSON.stringify(message)}\n`);
      git(["add", "packages/x/changes.json"]);
      git(["commit", "-q", "-m", message]);
    }

    function commitPlainChangeset(fixture: Repo): void {
      commitChangeset(fixture, "plain.md", '---\n"pkg": patch\n---\n\nPlain note.\n');
    }

    function flaggedFiles(repo: string, env: Record<string, string>): string[] {
      return findChangesetViolations(repo, undefined, env).map((v) => v.file);
    }

    it("ignores files changed on main after the branch point (merge-base diff)", () => {
      const fixture = makeRepo();
      const { repo, git } = fixture;
      commitChangesJson(fixture, "initial");
      git(["push", "-q", "origin", "main"]);
      git(["switch", "-q", "-c", "feature"]);
      writeFileSync(join(repo, "feature.txt"), "f\n");
      git(["add", "feature.txt"]);
      git(["commit", "-q", "-m", "feature"]);
      git(["switch", "-q", "main"]);
      commitChangesJson(fixture, "release commit on main");
      git(["push", "-q", "origin", "main"]);
      git(["switch", "-q", "feature"]);

      expect(findChangesetViolations(repo, undefined, pullRequestToMain)).toEqual([]);
    });

    it("still flags a changes.json edit made on the branch", () => {
      const fixture = makeRepo();
      fixture.git(["switch", "-q", "-c", "feature"]);
      commitChangesJson(fixture, "direct edit");

      expect(flaggedFiles(fixture.repo, pullRequestToMain)).toEqual(["packages/x/changes.json"]);
    });

    it("diffs a push to main against the before SHA instead of an empty FETCH_HEAD", () => {
      const fixture = makeRepo();
      const before = fixture.git(["rev-parse", "HEAD"]);
      commitPlainChangeset(fixture);
      fixture.git(["push", "-q", "origin", "main"]);

      const env = { GITHUB_EVENT_NAME: "push", GITHUB_EVENT_BEFORE: before };
      expect(flaggedFiles(fixture.repo, env)).toEqual([".changeset/plain.md"]);
    });

    it("does not flag changes.json written by a release merge in a push range", () => {
      const fixture = makeRepo();
      const before = fixture.git(["rev-parse", "HEAD"]);
      commitChangesJson(fixture, "release commit");
      fixture.git(["push", "-q", "origin", "main"]);

      const env = { GITHUB_EVENT_NAME: "push", GITHUB_EVENT_BEFORE: before };
      expect(findChangesetViolations(fixture.repo, undefined, env)).toEqual([]);
    });

    // The `x` check: a value that reached git as `--output=x` would have written that file.
    it.each<[string, Record<string, string>]>([
      ["falls back to origin/main when GITHUB_BASE_SHA and GITHUB_BASE_REF are empty strings",
        { GITHUB_BASE_SHA: "", GITHUB_BASE_REF: "", GITHUB_EVENT_NAME: "workflow_dispatch" }],
      ["ignores a non-SHA GITHUB_EVENT_BEFORE and falls back like the all-zero SHA",
        { GITHUB_EVENT_NAME: "push", GITHUB_EVENT_BEFORE: "--output=x" }],
      ["falls back to main for the all-zero before SHA of a new branch",
        { GITHUB_EVENT_NAME: "push", GITHUB_EVENT_BEFORE: "0".repeat(40) }],
    ])("%s", (_case, env) => {
      const fixture = makeRepo();
      fixture.git(["switch", "-q", "-c", "feature"]);
      commitPlainChangeset(fixture);

      expect(flaggedFiles(fixture.repo, env)).toEqual([".changeset/plain.md"]);
      expect(existsSync(join(fixture.repo, "x"))).toBe(false);
    });

    it("does not pass a non-SHA GITHUB_BASE_SHA to git", () => {
      const { repo } = makeRepo();

      const violations = findChangesetViolations(repo, undefined, { GITHUB_BASE_SHA: "--output=x" });

      expect(violations).toEqual([{ file: "git", detail: "GITHUB_BASE_SHA is not a valid commit SHA" }]);
      expect(existsSync(join(repo, "x"))).toBe(false);
    });
  });

  it("does not leak GIT_DIR/GIT_WORK_TREE into a parent repo (regression)", () => {
    // In-process `process.env.GIT_DIR = …` mutation does NOT reach
    // Bun.spawnSync's default (omitted-env) inheritance — verified: Bun
    // snapshots the real OS environ at process start, not the live JS
    // `process.env` object, for that path. A real Husky pre-push hook sets
    // GIT_DIR/GIT_WORK_TREE in its actual OS environ and then execs
    // `bun run …`, which genuinely inherits it. So this test spawns a real
    // child `bun` process with GIT_DIR/GIT_WORK_TREE in ITS environment —
    // that process then calls `findChangesetViolations` and every git spawn
    // nested inside it inherits the leak exactly like the real incident did.
    // Target repo: what the guard is told to operate on (repoRoot).
    const { root, remote, repo } = branchWithBareNote();
    const parent = join(root, "parent");
    const harnessPath = join(root, "harness.ts");

    // Parent repo: simulates the real, shared checkout a Husky pre-push
    // hook is running in. It shares the same origin, so a leaked fetch
    // would succeed against it (not just fail loudly).
    mkdirSync(parent, { recursive: true });
    runGit(root, ["init", "-q", parent]);
    runGit(root, ["config", "user.email", "parent@example.com"], parent);
    runGit(root, ["config", "user.name", "parent"], parent);
    writeFileSync(join(parent, "PARENT.md"), "parent\n");
    runGit(root, ["add", "PARENT.md"], parent);
    runGit(root, ["commit", "-q", "-m", "parent initial"], parent);
    runGit(root, ["remote", "add", "origin", remote], parent);

    const capture = (args: string[]): string => runGit(root, args, parent);
    const parentHeadBefore = capture(["rev-parse", "HEAD"]);
    const parentBranchBefore = capture(["rev-parse", "--abbrev-ref", "HEAD"]);
    const parentCommitCountBefore = capture(["rev-list", "--count", "HEAD"]);
    expect(existsSync(join(parent, ".git", "FETCH_HEAD"))).toBe(false);

    const guardPath = join(import.meta.dir, "guard-changes-json.ts");
    writeFileSync(
      harnessPath,
      [
        `import { findChangesetViolations } from ${JSON.stringify(guardPath)};`,
        `const violations = findChangesetViolations(${JSON.stringify(repo)}, undefined, { GITHUB_BASE_REF: "", GITHUB_EVENT_NAME: "push" });`,
        "console.log(JSON.stringify(violations));",
      ].join("\n"),
    );

    // The Husky pre-push hook's own environment: GIT_DIR/GIT_WORK_TREE
    // point at the PARENT repo, while the guard is told (via its own
    // repoRoot argument, baked into the harness above) to operate on `repo`.
    const hookEnv: Record<string, string> = {
      ...gitEnv(),
      GIT_DIR: join(parent, ".git"),
      GIT_WORK_TREE: parent,
    };
    const harnessResult = Bun.spawnSync(["bun", harnessPath], {
      cwd: repo,
      env: hookEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (harnessResult.exitCode !== 0) {
      throw new Error(`harness failed: ${harnessResult.stderr.toString()}`);
    }
    const violations = JSON.parse(harnessResult.stdout.toString().trim());

    // The guard must still report on `repo`'s own diff, not the parent's.
    expect(violations).toEqual([
      { file: ".changeset/missing.md", detail: "missing kumiko-changes metadata block" },
    ]);

    // The parent repo must be byte-for-byte untouched: no fetch landed
    // there, no branch got renamed, no foreign commit appeared.
    expect(existsSync(join(parent, ".git", "FETCH_HEAD"))).toBe(false);
    expect(capture(["rev-parse", "HEAD"])).toBe(parentHeadBefore);
    expect(capture(["rev-parse", "--abbrev-ref", "HEAD"])).toBe(parentBranchBefore);
    expect(capture(["rev-list", "--count", "HEAD"])).toBe(parentCommitCountBefore);
  });
});

describe("hotfix carry-back changes.json entries", () => {
  const file = "packages/some-feature/src/changes.json";
  const TAG = "@cosmicdrift/kumiko-framework@0.2.1";
  const mainEntries = [{ version: "0.3.0", type: "fix", title: "on main" }];
  const hotfixEntry = { version: "0.2.1", type: "fix", title: "hotfix" };
  const smuggled = { version: "0.2.2", type: "fix", title: "smuggled" };

  // Tags what is in the working tree as the hotfix release, then returns to main.
  function releaseTag(root: string, message: string): void {
    commitAll(root, message);
    runGit(root, ["tag", "-f", TAG]);
    runGit(root, ["reset", "-q", "--hard", "origin/main"]);
  }

  function writeEntries(root: string, entries: unknown): void {
    writeJson(join(root, file), entries);
  }

  // main holds `mainEntries`; the release tag holds them plus the hotfix entry.
  function buildCarryBackRepo(options: { tag: boolean } = { tag: true }): string {
    const root = featureRoot(mainEntries);
    initWithOriginMain(root);
    if (options.tag) {
      writeEntries(root, [...mainEntries, hotfixEntry]);
      releaseTag(root, "release");
    }
    runGit(root, ["checkout", "-q", "-b", "chore/carry-back-0.2.1"]);
    return root;
  }

  function pullRequest(root: string, headRepo = "org/repo", headRef = "chore/carry-back-0.2.1") {
    return {
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_HEAD_REF: headRef,
      GITHUB_REPOSITORY: "org/repo",
      GITHUB_EVENT_PATH: writeEvent(join(root, "event.json"), headRepo),
    };
  }

  it("allows the entries the release tag holds, in a same-repo pull request", () => {
    const root = buildCarryBackRepo();
    writeEntries(root, [...mainEntries, hotfixEntry]);

    expect(findChangesetViolations(root, [file], pullRequest(root))).toEqual([]);
  });

  it("allows them locally, taking the branch name from git", () => {
    const root = buildCarryBackRepo();
    writeEntries(root, [...mainEntries, hotfixEntry]);

    expect(findChangesetViolations(root, [file], {})).toEqual([]);
  });

  it("allows a changes.json the hotfix created, but no entry beyond the release tag", () => {
    const root = buildCarryBackRepo();
    const newFile = "packages/new-feature/src/changes.json";
    const write = (entries: unknown) => {
      mkdirSync(join(root, "packages/new-feature/src"), { recursive: true });
      writeJson(join(root, newFile), entries);
    };
    write([hotfixEntry]);
    releaseTag(root, "release with a new feature changelog");

    write([hotfixEntry]);
    expect(findChangesetViolations(root, [newFile], pullRequest(root))).toEqual([]);

    write([hotfixEntry, smuggled]);
    expect(findChangesetViolations(root, [newFile], pullRequest(root))).toHaveLength(1);
  });

  it("rejects a carry-back that leaves the file of main untouched", () => {
    const root = buildCarryBackRepo();
    writeEntries(root, mainEntries);

    const violations = findChangesetViolations(root, [], pullRequest(root));
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ file, detail: expect.stringContaining("1 entry(ies) of hotfix 0.2.1 are missing") });
  });

  it("rejects a carry-back that brings only one of two hotfix entries", () => {
    const root = buildCarryBackRepo();
    const secondEntry = { ...hotfixEntry, title: "second hotfix entry" };
    writeEntries(root, [...mainEntries, hotfixEntry, secondEntry]);
    releaseTag(root, "release with two hotfix entries");

    writeEntries(root, [...mainEntries, hotfixEntry]);
    expect(findChangesetViolations(root, [file], pullRequest(root))).toHaveLength(1);

    writeEntries(root, [...mainEntries, hotfixEntry, secondEntry]);
    expect(findChangesetViolations(root, [file], pullRequest(root))).toEqual([]);
  });

  it.each<[string, unknown[], string]>([
    ["a hotfix entry inserted more often than the release tag holds it",
      [...mainEntries, hotfixEntry, hotfixEntry], "org/repo"],
    ["an entry the release tag does not hold", [...mainEntries, hotfixEntry, smuggled], "org/repo"],
    ["a fork pull request", [...mainEntries, hotfixEntry], "attacker/repo"],
    ["a changed existing entry", [{ ...mainEntries[0], title: "rewritten" }, hotfixEntry], "org/repo"],
    ["a removed existing entry", [hotfixEntry], "org/repo"],
  ])("rejects %s", (_case, entries, headRepo) => {
    const root = buildCarryBackRepo();
    writeEntries(root, entries);

    expect(findChangesetViolations(root, [file], pullRequest(root, headRepo))).toHaveLength(1);
  });

  it("rejects when the release tag is missing", () => {
    const root = buildCarryBackRepo({ tag: false });
    writeEntries(root, [...mainEntries, hotfixEntry]);

    expect(findChangesetViolations(root, [file], pullRequest(root)).map(({ detail }) => detail)).toEqual([
      expect.stringContaining("run git fetch origin --tags"),
      expect.stringContaining("direct changes.json edits are forbidden"),
    ]);
  });

  it("rejects other branch names, including a version that is not strictly 0.X.Y", () => {
    const root = buildCarryBackRepo();
    writeEntries(root, [...mainEntries, hotfixEntry]);

    for (const headRef of ["feat/carry-back-0.2.1", "chore/carry-back-0.2", "chore/carry-back-1.2.1", "chore/carry-back-0.2.1-x"]) {
      expect(findChangesetViolations(root, [file], pullRequest(root, "org/repo", headRef))).toHaveLength(1);
    }
  });

  it("opens nothing for a push event", () => {
    const root = buildCarryBackRepo();
    writeEntries(root, [...mainEntries, hotfixEntry]);

    expect(carryBackReleaseVersion(root, { GITHUB_EVENT_NAME: "push" })).toBeUndefined();
  });
});
