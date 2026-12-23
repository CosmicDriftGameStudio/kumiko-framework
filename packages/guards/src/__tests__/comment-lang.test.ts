import { describe, expect, spyOn, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitEnv } from "../_lib/git-env";
import { isGermanComment, runCommentLangCli, scanGermanComments } from "../guard-comment-lang";
import { writeRepo } from "./parent-workspace-fixture";
import { useTempDirs, writeFiles } from "./source-fixtures";

const CLI_PATH = join(import.meta.dir, "..", "cli.ts");
const GERMAN = "// Dieser Wert wird nicht benötigt\n";
const ENGLISH = "// Explains why the value is cached\n";
const CODE = "export const x = 1;\n";
const tempDir = useTempDirs();

function git(cwd: string, ...args: string[]): void {
  const proc = Bun.spawnSync(["git", "-c", "user.email=t@t.test", "-c", "user.name=t", ...args], {
    cwd,
    env: gitEnv(),
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${proc.stderr.toString()}`);
}

async function commentLang(cwd: string, ...flags: string[]) {
  const command = ["bun", CLI_PATH, "comment-lang", ...flags];
  const proc = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe", env: gitEnv() });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

function fixtureGitRepo(): string {
  const dir = tempDir("comment-lang-fixture-", { "tsconfig.json": "{}" });
  writeRepo(dir, { name: "comment-lang-fixture", layout: "flat" });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "feature");
  return dir;
}

function addCommit(dir: string, file: string, content: string): void {
  writeFiles(dir, { [file]: content });
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
}

describe("kumiko-guards comment-lang", () => {
  test.each<[string, boolean, string]>([
    ["marker words", true, "// wenn der Wert nicht gesetzt ist"],
    ["English sentence", false, "// returns the value when present"],
    ["SPDX header", false, "// SPDX-License-Identifier: MIT"],
    ["licence header", false, "// MIT License"],
    ["short English comment", false, "// retry once, then bail"],
    ["a single German word in English", false, "// the value is cached bei the caller"],
    ["German sentence with markers", true, "// Der Wert wird nicht gespeichert, wenn er fehlt"],
    ["umlaut with a pronoun", true, "// wir prüfen den Wert"],
    ["umlaut in a phrase", true, "// Prüfung bei Zürich"],
    ["markers without umlaut", true, "// Der Wert wird nicht gespeichert"],
    ["weak function word with umlaut", true, "// Prüfe ob vi.hoisted in derselben Datei steht"],
    ["weak word with umlaut, leading", true, "// Dünn, sammelt nur die Features"],
    ["weak word with umlaut, long", true, "// Ausgewähltes Segment zeigt jetzt aria-checked"],
    ["weak word with umlaut, proper noun", true, "// nur ein Zürich-Fixture"],
    ["weak word without umlaut", false, "// check one thing, nur der Name"],
    ["capitalised umlaut word: company", false, "// Müller GmbH"],
    ["capitalised umlaut word: city", false, "// Zürich"],
    ["capitalised umlaut word: compound", false, "// Ärzte-Liste"],
    ["capitalised umlaut words in English", false, "// fixture: Müller GmbH in Zürich"],
    ["capitalised umlaut word: noun", false, "// Prüfung"],
  ])("isGermanComment, %s: %p for %p", (_name, german, comment) => {
    expect(isGermanComment(comment)).toBe(german);
  });

  test.each<[string, string, number[]]>([
    [
      "flags German markers and honours the ignore tag",
      `${["const a = `$", "{{ x: 1 }.x}`; // prüfen"].join("")}\n// kumiko-lint-ignore comment-lang legacy text für Tests\nconst b = 1;`,
      [1],
    ],
    [
      "honours the ignore tag inside a comma-separated slug list",
      "// kumiko-lint-ignore raw-sql,comment-lang legacy text für Tests\nconst b = 1;",
      [],
    ],
  ])("scanner %s", (_name, source, expectedLines) => {
    expect(scanGermanComments(source, "f.ts").map((site) => site.line)).toEqual(expectedLines);
  });

  test("--touched fails on a newly added German comment", async () => {
    const dir = fixtureGitRepo();
    addCommit(dir, "src/new.ts", `${GERMAN}${CODE}`);
    const result = await commentLang(dir, "--touched", "--base=main");
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("src/new.ts");
    expect(result.stdout).toContain(":1  // Dieser Wert wird nicht benötigt");
  });

  test("--touched passes for an English comment and for an untouched German one", async () => {
    const dir = fixtureGitRepo();
    addCommit(dir, "src/old.ts", "// Alt: wird nicht geändert\nexport const old = 1;\n");
    git(dir, "checkout", "-q", "main");
    git(dir, "merge", "-q", "--ff-only", "feature");
    git(dir, "checkout", "-q", "-b", "next");
    addCommit(dir, "src/new.ts", `${ENGLISH}${CODE}`);
    expect((await commentLang(dir, "--touched", "--base=main")).exitCode).toBe(0);
  });

  test.each<[string, string, string, number, string]>([
    [
      "reads committed content: a local uncommitted translation does not hide it",
      GERMAN,
      "// This value is unused\n",
      1,
      "src/new.ts",
    ],
    ["ignores an uncommitted German comment that is not in HEAD", ENGLISH, GERMAN, 0, ""],
  ])("--touched %s", async (_name, committed, uncommitted, exitCode, stdoutPart) => {
    const dir = fixtureGitRepo();
    addCommit(dir, "src/new.ts", `${committed}${CODE}`);
    writeFileSync(join(dir, "src/new.ts"), `${uncommitted}${CODE}`);
    const result = await commentLang(dir, "--touched", "--base=main");
    expect(result.exitCode).toBe(exitCode);
    expect(result.stdout).toContain(stdoutPart);
  });

  test("rejects unknown flags", async () => {
    expect((await commentLang(fixtureGitRepo(), "--bogus")).exitCode).toBe(1);
  });

  test("a baseline file containing JSON null fails with the drift message, no crash", async () => {
    const dir = fixtureGitRepo();
    writeFiles(dir, {
      "src/a.ts": "export const a = 1;\n",
      ".kumiko-comment-lang-baseline.json": "null\n",
    });
    const result = await commentLang(dir);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("Baseline format drift");
    expect(result.stderr).not.toContain("TypeError");
  });
});

describe("kumiko-guards comment-lang — tooling and framework repo scope", () => {
  test("scans a repo whose manifest kind is tooling", async () => {
    const dir = tempDir("comment-lang-tooling-");
    const manifest = {
      kind: "tooling" as const,
      sourceRoots: ["src"],
      testGlobs: ["src/**/*.test.ts"],
    };
    writeRepo(dir, { name: "tooling-fixture", layout: { manifest } });
    writeFiles(dir, { "src/a.ts": GERMAN });
    const result = await commentLang(dir, "--list");
    expect(result.stdout).toContain("2 files checked, 1 German comment(s) found");
    expect(result.exitCode).toBe(0);
  });

  test("scans every manifest source root, not only packages/*/src", async () => {
    const dir = tempDir("comment-lang-framework-");
    const manifest = {
      kind: "framework" as const,
      sourceRoots: ["packages/*/src", "packages/*/bin", "samples", "scripts", "bin"],
      testGlobs: ["packages/*/src/**/*.test.ts"],
    };
    writeRepo(dir, { name: "kumiko-framework", layout: { manifest } });
    const files = ["samples/apps/demo/a.ts", "bin/b.ts", "scripts/c.ts", "packages/pkg/bin/d.ts"];
    writeFiles(dir, Object.fromEntries(files.map((file) => [file, GERMAN])));
    const result = await commentLang(dir, "--list", "--no-baseline");
    expect(result.stdout).toContain("samples/apps/demo/a.ts:1");
    expect(result.stdout).toContain("bin/b.ts:1");
    expect(result.stdout).toContain("scripts/c.ts:1");
    expect(result.stdout).toContain("packages/pkg/bin/d.ts:1");
  });
});

// Lines that end in a template placeholder are assembled so this file stays literal-free of them.
const template = (name: string, rest: string) =>
  [`const s = \`a $`, `{${name}}\`; ${rest}`].join("");
const TEST_COMMENT = "// deutscher Kommentar für den Test";
const WIDTH_COMMENT = "// deutscher Kommentar hier über die Breite";

describe("scanGermanComments — division vs regex", () => {
  test.each<[string, string, number]>([
    ["a division before a trailing comment", `const half = width / 2; ${WIDTH_COMMENT}\n`, 1],
    [
      "a brace inside a comment after a division does not desync later comments",
      `const half = width / 2; // { deutscher Kommentar über die Breite\n${["const other = `x $", "{half}`; // noch ein deutscher Kommentar für die Höhe"].join("")}\n`,
      2,
    ],
    [
      "a regex literal containing a brace after an operator",
      `const re = /\\{/;\n${template("re", TEST_COMMENT)}\n`,
      1,
    ],
    ["division after a non-null postfix", `const half = width! / 2; ${WIDTH_COMMENT}\n`, 1],
    ["division after a member named from", `const half = range.from / 2; ${WIDTH_COMMENT}\n`, 1],
    ["division after an identifier named type", `const half = type / 2; ${WIDTH_COMMENT}\n`, 1],
    ["division after a chained non-null", `const half = a!! / 2; ${WIDTH_COMMENT}\n`, 1],
    ["a negated regex literal", `const ok = !/\\{/.test(s);\n${template("ok", TEST_COMMENT)}\n`, 1],
    [
      "a regex after return",
      `function f(s: string) { return /\\{/.test(s); }\n${template("f", TEST_COMMENT)}\n`,
      1,
    ],
  ])("%s", (_name, source, count) => {
    expect(scanGermanComments(source, "probe.ts")).toHaveLength(count);
  });
});

describe("kumiko-guards comment-lang — push root", () => {
  function listedCounts(cwd: string, vars: Readonly<Record<string, string>>): string {
    const lines: string[] = [];
    const logSpy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      lines.push(args.join(" "));
    });
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      runCommentLangCli(["--list"], cwd, vars);
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
    return lines.join("\n");
  }

  test("a push root without a matching KUMIKO_CLI_SCOPE does not redirect the scan", () => {
    const cleanRepo = tempDir("comment-lang-clean-");
    const staleRepo = tempDir("comment-lang-stale-");
    writeRepo(cleanRepo, { name: "clean-fixture", layout: "flat" });
    writeRepo(staleRepo, { name: "stale-fixture", layout: "flat" });
    writeFiles(staleRepo, { "src/a.ts": GERMAN });
    const root = { KUMIKO_PUSH_REPO_ROOT: staleRepo };
    const scoped = (scope: string) => ({ ...root, KUMIKO_CLI_SCOPE: scope });

    expect(listedCounts(cleanRepo, root)).toContain("0 German comment(s) found");
    expect(listedCounts(cleanRepo, scoped("clean-fixture"))).toContain("0 German comment(s) found");
    expect(listedCounts(cleanRepo, scoped("stale-fixture"))).toContain("1 German comment(s) found");
  });
});
