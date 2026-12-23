import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, sep } from "node:path";
import { findPackageChangelogFiles } from "@cosmicdrift/kumiko-framework/upgrade-cli";
import { makeContext, makeSpyOutput, makeTempCwd } from "../_test-helpers";
import { changesCommand, formatJsonWithBiome } from "../changes";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  cleanups.length = 0;
});

function tmp(files: Record<string, string>): string {
  const temp = makeTempCwd(files);
  cleanups.push(temp.cleanup);
  return temp.cwd;
}

async function run(cwd: string, argv: string[]) {
  const spy = makeSpyOutput();
  const exit = await changesCommand.run(makeContext({ cwd, argv, out: spy.out }));
  return { exit, logs: [...spy.logs], errs: [...spy.errs] };
}

const FRAMEWORK = "@cosmicdrift/kumiko-framework";
const BUNDLED = "@cosmicdrift/kumiko-bundled-features";
const GUARDS = "@cosmicdrift/kumiko-guards";
const FRAMEWORK_CHANGES = "packages/framework/src/changes.json";
const SESSIONS_CHANGES = "packages/bundled-features/src/sessions/changes.json";
const GUARDS_CHANGES = "packages/guards/src/changes.json";
const CODEMOD = "scripts/codemod/my-codemod.ts";
const FRAMEWORK_REPO_ROOT = join(import.meta.dir, "..", "..", "..");

const frameworkFixture = (): Record<string, string> => ({
  "packages/framework/package.json": JSON.stringify({ name: FRAMEWORK, version: "0.276.0" }),
  [FRAMEWORK_CHANGES]: "[]",
});
const bundledPackage = {
  "packages/bundled-features/package.json": JSON.stringify({ name: BUNDLED, version: "0.276.0" }),
};
const sessionsFixture = () => ({ ...bundledPackage, [SESSIONS_CHANGES]: "[]" });
const guardsPackage = {
  "packages/guards/package.json": JSON.stringify({ name: GUARDS, version: "0.34.1" }),
};
const codemodFixture = () => ({
  ...frameworkFixture(),
  [`packages/feature-ast/src/${CODEMOD}`]: "export {};\n",
});

// `meta` is the body of the kumiko-changes block, one "key: value" per line.
const changeset = (meta: string, pkg = FRAMEWORK, bump = "patch") =>
  `---\n"${pkg}": ${bump}\n---\n\nx\n\n<!-- kumiko-changes\n${meta}\n-->\n`;
const release = (name: string, changesets: string[], newVersion = "0.277.0") => ({
  name,
  newVersion,
  changesets,
});
const statusJson = (...releases: ReturnType<typeof release>[]) =>
  JSON.stringify({
    changesets: releases.flatMap((entry) => entry.changesets.map((id) => ({ id }))),
    releases,
  });
const statusFile = (cwd: string) => join(cwd, ".changeset-status.json");
const fold = (cwd: string, ...flags: string[]) =>
  run(cwd, ["fold", "--status", statusFile(cwd), ...flags]);
const readText = (cwd: string, path = FRAMEWORK_CHANGES) => readFileSync(join(cwd, path), "utf-8");
const readChanges = (cwd: string, path = FRAMEWORK_CHANGES) => JSON.parse(readText(cwd, path));

// Releases the changeset file that `changes add` wrote and folds it.
function foldAdded(cwd: string, path: string) {
  writeFileSync(statusFile(cwd), statusJson(release(FRAMEWORK, [basename(path, ".md")])));
  return fold(cwd);
}

const breakingArgs = (title: string, migration: string) =>
  ["add", "--breaking", "--title", title, "--migration", migration];
const forFramework = ["--feature", "framework"];

describe("changes add", () => {
  test("writes structured metadata to a new changeset", async () => {
    const cwd = tmp(frameworkFixture());

    const result = await run(cwd, [
      ...breakingArgs("Remove the old flow", "Use the new flow"),
      ...["--detail", "Update callers first.", "--affects", "oldFlow, legacyFlow"],
      ...forFramework,
    ]);

    expect(result.exit).toBe(0);
    expect(result.logs).toHaveLength(1);
    const path = result.logs[0]!;
    expect(path).toEndWith(".changeset/framework-remove-the-old-flow.md");
    const written = readFileSync(path, "utf-8");
    expect(written).toContain(`"${FRAMEWORK}": minor`);
    expect(written).toContain("migration: |\n  Use the new flow");
    expect(written).toContain("affects: oldFlow, legacyFlow");
    expect(readText(cwd)).toBe("[]");
  });

  test("derives the feature from a nested feature cwd", async () => {
    const cwd = tmp({
      ...sessionsFixture(),
      "packages/bundled-features/src/sessions/feature.ts": "export {};",
    });

    const result = await run(join(cwd, "packages/bundled-features/src/sessions"), [
      ...["add", "--fix", "--title", "Derived feature"],
    ]);

    expect(result.exit).toBe(0);
    expect(result.logs[0]).toEndWith(".changeset/sessions-derived-feature.md");
  });

  test("resolves a standalone framework package (packages/guards) as a feature target", async () => {
    const cwd = tmp({ ...frameworkFixture(), ...guardsPackage });

    const result = await run(cwd, [
      ...["add", "--fix", "--title", "Spawned git calls no longer inherit GIT_DIR"],
      ...["--detail", "Guards now pass an allowlisted environment to git."],
      ...["--feature", "guards"],
    ]);

    expect(result.exit).toBe(0);
    const path = result.logs[0]!;
    expect(path).toContain(`${sep}.changeset${sep}guards-`);
    expect(path).toEndWith(".md");
    const written = readFileSync(path, "utf-8");
    expect(written).toContain(`"${GUARDS}": patch`);
    expect(written).toContain("feature: guards");
    // `changes add` must not create a changes.json; `changes fold` writes it on first release.
    expect(existsSync(join(cwd, GUARDS_CHANGES))).toBe(false);
  });

  function availableFeatures(errs: string[]): string[] {
    const match = errs.join("\n").match(/Available: (.+)$/m);
    if (!match?.[1]) throw new Error(`no "Available:" list in errors: ${errs.join("\n")}`);
    return match[1].split(", ");
  }

  test("does not resolve packages/bundled-features itself as a feature target", async () => {
    const cwd = tmp({ ...frameworkFixture(), ...sessionsFixture(), ...guardsPackage });

    const result = await run(cwd, [
      ...["add", "--fix", "--title", "x", "--feature", "bundled-features"],
    ]);

    expect(result.exit).toBe(1);
    expect(result.errs.join("\n")).toContain('Unknown feature "bundled-features"');
    const available = availableFeatures(result.errs);
    expect(available).not.toContain("bundled-features");
    expect(available).toContain("sessions");
    expect(available).toContain("guards");
  });

  test("does not resolve a packages/<name> directory without its own package.json", async () => {
    const cwd = tmp({ ...frameworkFixture(), "packages/dist-only/README.md": "not a package" });

    const result = await run(cwd, ["add", "--fix", "--title", "x", "--feature", "dist-only"]);

    expect(result.exit).toBe(1);
    expect(result.errs.join("\n")).toContain('Unknown feature "dist-only"');
    expect(availableFeatures(result.errs)).not.toContain("dist-only");
  });

  test.each<[string, Record<string, string>, string, string[], string]>([
    [
      "an improvement is written as patch, only a breaking change bumps minor",
      {},
      "--improvement",
      ["--title", "Faster boot"],
      `"${FRAMEWORK}": patch`,
    ],
    [
      "still resolves framework via its own special case when a standalone package also exists",
      guardsPackage,
      "--fix",
      ["--title", "Framework-only change"],
      "feature: framework",
    ],
  ])("%s", async (_name, extraFiles, type, title, expected) => {
    const cwd = tmp({ ...frameworkFixture(), ...extraFiles });

    const result = await run(cwd, ["add", type, ...title, ...forFramework]);

    expect(result.exit).toBe(0);
    const written = readFileSync(result.logs[0]!, "utf-8");
    expect(written).toContain(`"${FRAMEWORK}": patch`);
    expect(written).toContain(expected);
  });
});

describe("changes add validation and round-trips", () => {
  const fixX = ["--fix", "--title", "x"];

  test.each<[string, () => Record<string, string>, string[], string]>([
    [
      "rejects multiple type flags",
      sessionsFixture,
      ["--fix", "--improvement", "--title", "x", "--feature", "sessions"],
      "Exactly one of --breaking, --improvement, or --fix",
    ],
    [
      "rejects breaking changes without migration",
      sessionsFixture,
      ["--breaking", "--title", "Remove it", "--feature", "sessions"],
      "requires --migration",
    ],
    ["requires --title", frameworkFixture, ["--fix", ...forFramework], "--title is required"],
    [
      "rejects an unknown --feature",
      frameworkFixture,
      [...fixX, "--feature", "nope"],
      'Unknown feature "nope"',
    ],
    [
      "rejects a multi-line --title",
      frameworkFixture,
      ["--fix", "--title", "a\nb", ...forFramework],
      "--title must be a single line",
    ],
    [
      "rejects a multi-line --feature",
      frameworkFixture,
      [...fixX, "--feature", "framework\nx"],
      "--feature must be a single line",
    ],
    [
      "rejects a --migration line that would close the metadata block",
      frameworkFixture,
      ["--breaking", "--title", "x", "--migration", "first\n--> new", ...forFramework],
      '--migration must not contain a line starting with "-->"',
    ],
    [
      "a manual breaking change without --affects is rejected",
      frameworkFixture,
      ["--breaking", "--title", "Remove it", "--migration", "Use the new flow", ...forFramework],
      "--breaking requires --affects",
    ],
  ])("%s", async (_name, fixture, flags, message) => {
    const cwd = tmp(fixture());

    const result = await run(cwd, ["add", ...flags]);

    expect(result.exit).toBe(1);
    expect(result.errs.join("\n")).toContain(message);
    expect(existsSync(join(cwd, ".changeset"))).toBe(false);
  });

  test("appends a counter suffix when the changeset file name is taken", async () => {
    const cwd = tmp(frameworkFixture());
    const argv = ["add", "--fix", "--title", "Same title", ...forFramework];

    const first = await run(cwd, argv);
    const second = await run(cwd, argv);

    expect(first.logs[0]).toEndWith(".changeset/framework-same-title.md");
    expect(second.exit).toBe(0);
    expect(second.logs[0]).toEndWith(".changeset/framework-same-title-2.md");
  });

  test("--affects all is written as `all` and --affects needs --breaking", async () => {
    const cwd = tmp(frameworkFixture());

    const added = await run(cwd, [
      ...breakingArgs("Remove it", "Use the new flow"),
      ...forFramework,
      ...["--affects", "all"],
    ]);
    expect(added.exit).toBe(0);
    expect(readFileSync(added.logs[0]!, "utf-8")).toContain("\naffects: all\n");

    const onFix = await run(cwd, [
      ...["add", "--fix", "--title", "A fix", "--affects", "oldFlow"],
      ...forFramework,
    ]);
    expect(onFix.exit).toBe(1);
    expect(onFix.errs.join("\n")).toContain("--affects is only allowed with --breaking");
  });

  test("--affects survives parse and fold", async () => {
    const cwd = tmp(frameworkFixture());
    const added = await run(cwd, [
      ...breakingArgs("Remove the old flow", "Use the new flow"),
      ...["--affects", "oldFlow, @cosmicdrift/old-pkg"],
      ...forFramework,
    ]);
    expect(added.exit).toBe(0);

    expect((await foldAdded(cwd, added.logs[0]!)).exit).toBe(0);
    expect(readChanges(cwd)).toEqual([
      {
        version: "0.277.0",
        type: "breaking",
        title: "Remove the old flow",
        migration: "Use the new flow",
        affects: ["oldFlow", "@cosmicdrift/old-pkg"],
      },
    ]);
  });

  test("--codemod survives parse and fold", async () => {
    const cwd = tmp(codemodFixture());

    const added = await run(cwd, [
      ...breakingArgs("Rename the thing", "Run the codemod"),
      ...["--codemod", CODEMOD],
      ...forFramework,
    ]);
    expect(added.errs).toEqual([]);
    expect(added.exit).toBe(0);
    const path = added.logs[0]!;
    expect(readFileSync(path, "utf-8")).toContain(`codemod: ${CODEMOD}`);

    expect((await foldAdded(cwd, path)).exit).toBe(0);
    expect(readChanges(cwd)).toEqual([
      {
        version: "0.277.0",
        type: "breaking",
        title: "Rename the thing",
        migration: "Run the codemod",
        codemod: CODEMOD,
      },
    ]);
  });

  test("--manual-after-codemod survives parse and fold, and needs --codemod", async () => {
    const cwd = tmp(codemodFixture());
    const baseArgs = [
      ...breakingArgs("Rename the thing", "Review"),
      ...["--affects", "oldName"],
      ...forFramework,
    ];

    const withoutCodemod = await run(cwd, [...baseArgs, "--manual-after-codemod"]);
    expect(withoutCodemod.exit).toBe(1);
    expect(withoutCodemod.errs.join("\n")).toContain("--manual-after-codemod requires --codemod");

    const added = await run(cwd, [...baseArgs, "--codemod", CODEMOD, "--manual-after-codemod"]);
    expect(added.exit).toBe(0);
    const path = added.logs[0]!;
    expect(readFileSync(path, "utf-8")).toContain("manualAfterCodemod: true");

    expect((await foldAdded(cwd, path)).exit).toBe(0);
    expect(readChanges(cwd)).toEqual([
      {
        version: "0.277.0",
        type: "breaking",
        title: "Rename the thing",
        migration: "Review",
        codemod: CODEMOD,
        manualAfterCodemod: true,
        affects: ["oldName"],
      },
    ]);
  });
});

describe("changes fold", () => {
  const flowFix = changeset("feature: framework\ntype: fix\ntitle: Fixes the framework flow");
  // Framework fixture with exactly one released framework changeset.
  const released = (id: string, content: string): Record<string, string> => ({
    ...frameworkFixture(),
    [`.changeset/${id}.md`]: content,
    ".changeset-status.json": statusJson(release(FRAMEWORK, [id])),
  });

  test("is a no-op without a .changeset directory", async () => {
    const cwd = tmp({ ...frameworkFixture(), ".changeset-status.json": statusJson() });

    const result = await fold(cwd);

    expect(result.exit).toBe(0);
    expect(result.logs.join("\n")).toContain("no changesets to fold");
  });

  test("folds a changeset into the feature changelog with the release version", async () => {
    const previous = { version: "0.275.0", type: "fix", title: "Previous fix" };
    const cwd = tmp({
      ...released("framework-fix", flowFix),
      [FRAMEWORK_CHANGES]: JSON.stringify([previous]),
    });

    expect((await fold(cwd)).exit).toBe(0);
    expect(readChanges(cwd)).toEqual([
      { version: "0.277.0", type: "fix", title: "Fixes the framework flow" },
      previous,
    ]);

    expect((await fold(cwd)).exit).toBe(0);
    expect(readChanges(cwd)).toHaveLength(2);
  });

  test("folds a standalone package (packages/guards) into the file the upgrade CLI reads", async () => {
    const meta = "feature: guards\ntype: fix\ntitle: Guards fix";
    const cwd = tmp({
      ...frameworkFixture(),
      ...guardsPackage,
      ".changeset/guards-fix.md": changeset(meta, GUARDS),
      ".changeset-status.json": statusJson(release(GUARDS, ["guards-fix"], "0.34.2")),
    });

    const result = await fold(cwd);

    expect(result.exit).toBe(0);
    expect(readChanges(cwd, GUARDS_CHANGES)).toEqual([
      { version: "0.34.2", type: "fix", title: "Guards fix" },
    ]);
    expect(findPackageChangelogFiles(cwd)).toContain(join(cwd, GUARDS_CHANGES));
  });

  test("reads all target changelogs before writing any updates", async () => {
    const previous = [{ version: "0.275.0", type: "fix", title: "Previous framework fix" }];
    const sessionsMeta = "feature: sessions\ntype: fix\ntitle: Sessions fix";
    const cwd = tmp({
      ...frameworkFixture(),
      [FRAMEWORK_CHANGES]: JSON.stringify(previous),
      ...bundledPackage,
      [SESSIONS_CHANGES]: "not json",
      ".changeset/a-framework-fix.md": changeset(
        "feature: framework\ntype: fix\ntitle: Framework fix",
      ),
      ".changeset/b-sessions-fix.md": changeset(sessionsMeta, BUNDLED),
      ".changeset-status.json": statusJson(
        release(FRAMEWORK, ["a-framework-fix"]),
        release(BUNDLED, ["b-sessions-fix"]),
      ),
    });

    const result = await fold(cwd);

    expect(result.exit).toBe(1);
    expect(result.errs.join("\n")).toContain("invalid changelog");
    expect(readChanges(cwd)).toEqual(previous);
  });

  test("--dry-run names changeset file and feature when the feature does not resolve", async () => {
    const meta = "feature: api\ntype: fix\ntitle: Logs rejected 4xx handlers";
    const cwd = tmp(released("framework-log-4xx", changeset(meta)));

    const result = await fold(cwd, "--dry-run");

    expect(result.exit).toBe(1);
    expect(result.errs.join("\n")).toContain(
      '.changeset/framework-log-4xx.md: unknown feature "api"',
    );
    expect(readText(cwd)).toBe("[]");
  });

  test("skips unreleased changesets, keeps same-title breaking changes with other detail", async () => {
    const block = (detail: string) =>
      changeset(
        `feature: framework\ntype: breaking\ntitle: Same title\ndetail: ${detail}\n` +
          "migration: Rename it\naffects: all",
        FRAMEWORK,
        "minor",
      );
    const cwd = tmp({
      ...frameworkFixture(),
      ".changeset/a.md": block("first"),
      ".changeset/b.md": block("second"),
      ".changeset/ignored.md":
        "---\n---\n\nx\n\n<!-- kumiko-changes\nfeature: framework\ntype: fix\ntitle: Not released\n-->\n",
      ".changeset-status.json": statusJson(release(FRAMEWORK, ["a", "b"])),
    });

    const result = await fold(cwd);

    expect(result.exit).toBe(0);
    const entries: { detail?: string }[] = readChanges(cwd);
    expect(entries.map((entry) => entry.detail).sort()).toEqual(["first", "second"]);
  });

  test("fold keeps detail only on breaking entries", async () => {
    const meta = (type: string, title: string, detail: string) =>
      `feature: framework\ntype: ${type}\ntitle: ${title}\ndetail: ${detail}`;
    const breaking = `${meta("breaking", "Breaking change", "breaking prose")}\n`;
    const cwd = tmp({
      ...frameworkFixture(),
      ".changeset/a-breaking.md": changeset(
        `${breaking}migration: Rename it\naffects: all`,
        FRAMEWORK,
        "minor",
      ),
      ".changeset/b-fix.md": changeset(meta("fix", "A fix", "fix prose")),
      ".changeset/c-improvement.md": changeset(
        meta("improvement", "An improvement", "improvement prose"),
      ),
      ".changeset-status.json": statusJson(
        release(FRAMEWORK, ["a-breaking", "b-fix", "c-improvement"]),
      ),
    });

    const result = await fold(cwd);

    expect(result.exit).toBe(0);
    expect(readChanges(cwd)).toEqual([
      {
        version: "0.277.0",
        type: "breaking",
        title: "Breaking change",
        detail: "breaking prose",
        migration: "Rename it",
      },
      { version: "0.277.0", type: "fix", title: "A fix" },
      { version: "0.277.0", type: "improvement", title: "An improvement" },
    ]);
  });

  test("strips detail from non-breaking entries in every changes.json, also without change", async () => {
    const alreadyShort = [{ version: "0.34.1", type: "fix", title: "Already short" }];
    const guardsChanges = `${JSON.stringify(alreadyShort, null, 2)}\n`;
    const sessionsEntry = {
      version: "0.10.0",
      type: "improvement",
      title: "Sessions improvement",
      codemod: "scripts/codemod/x.ts",
    };
    const sessionsBefore = JSON.stringify([{ ...sessionsEntry, detail: "prose" }]);
    const oldFix = { version: "0.275.0", type: "fix", title: "Old fix" };
    const oldBreak = {
      version: "0.274.0",
      type: "breaking",
      title: "Old break",
      detail: "kept",
      migration: "m",
    };
    const cwd = tmp({
      ...released("framework-fix", changeset("feature: framework\ntype: fix\ntitle: New fix")),
      ...bundledPackage,
      [FRAMEWORK_CHANGES]: JSON.stringify([{ ...oldFix, detail: "old prose" }, oldBreak]),
      [SESSIONS_CHANGES]: sessionsBefore,
      [GUARDS_CHANGES]: guardsChanges,
    });

    const dry = await fold(cwd, "--dry-run");
    expect(dry.exit).toBe(0);
    const dryLogs = dry.logs.join("\n");
    expect(dryLogs).toContain("would update");
    expect(dryLogs).toContain(SESSIONS_CHANGES);
    expect(dryLogs).not.toContain(GUARDS_CHANGES);
    expect(readText(cwd, SESSIONS_CHANGES)).toBe(sessionsBefore);

    expect((await fold(cwd)).exit).toBe(0);
    expect(readChanges(cwd)).toEqual([
      { version: "0.277.0", type: "fix", title: "New fix" },
      oldFix,
      oldBreak,
    ]);
    expect(readChanges(cwd, SESSIONS_CHANGES)).toEqual([sessionsEntry]);
    expect(readText(cwd, GUARDS_CHANGES)).toBe(guardsChanges);
  });

  test("writes changes.json in the repo's Biome format and leaves it alone on refold", async () => {
    const repoBiome = JSON.parse(readFileSync(join(FRAMEWORK_REPO_ROOT, "biome.json"), "utf-8"));
    const meta =
      "feature: framework\ntype: breaking\ntitle: Remove the old flow\n" +
      "migration: |\n  Use the new flow\naffects: audit:query, AuditQueries";
    const cwd = tmp({
      ...released("framework-break", changeset(meta, FRAMEWORK, "minor")),
      "biome.json": JSON.stringify({ formatter: repoBiome.formatter, json: repoBiome.json }),
    });

    expect((await fold(cwd)).exit).toBe(0);
    const folded = readText(cwd);
    expect(folded).toContain('"affects": ["audit:query", "AuditQueries"]');
    expect(await formatJsonWithBiome(cwd, FRAMEWORK_CHANGES, folded)).toBe(folded);

    const afterRelease = join(cwd, ".changeset-status-after.json");
    writeFileSync(afterRelease, statusJson());
    const again = await run(cwd, ["fold", "--status", afterRelease, "--dry-run"]);
    expect(again.exit).toBe(0);
    expect(again.logs.join("\n")).not.toContain("would update");
  });

  test("fold writes nothing when Biome cannot format", async () => {
    const cwd = tmp({ ...released("framework-fix", flowFix), "biome.json": "{ not valid json" });

    const result = await fold(cwd);

    expect(result.exit).toBe(1);
    expect(result.errs.join("\n")).toContain("biome format failed");
    expect(readText(cwd)).toBe("[]");
  });

  test("--dry-run reports the resolved update without writing it", async () => {
    const cwd = tmp(released("framework-fix", flowFix));

    const result = await fold(cwd, "--dry-run");

    expect(result.exit).toBe(0);
    expect(result.logs.join("\n")).toContain("would update");
    expect(readText(cwd)).toBe("[]");
  });
});
