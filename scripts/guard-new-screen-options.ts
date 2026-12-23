#!/usr/bin/env bun
/**
 * Guard: a new optional screen option needs a stated reason. An option is new when its type did not have
 * it at the merge base and its name is declared more often than before, so moving one into a shared type
 * is free and copying one into a second type is not. A changeset added or changed on the branch then has
 * to say `Existing options: <why it replaces nothing and none of them is enough>`.
 *
 * Usage:
 *   bun scripts/guard-new-screen-options.ts
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gitEnv } from "@cosmicdrift/kumiko-guards";
import { Project, SyntaxKind } from "ts-morph";

const TYPES_DIR = "packages/types/src";
const SCREEN_FILE_RE = /^screen.*\.ts$/;
const CHANGESET_RE = /^\.changeset\/(?!README\.md$)[^/]+\.md$/;
const REASON_RE = /^Existing options:[ \t]*\S/m;

type ScreenOption = { readonly owner: string; readonly name: string };

const parser = new Project({ useInMemoryFileSystem: true, skipLoadingLibFiles: true });

function screenOptionsOf(source: string): ScreenOption[] {
  const file = parser.createSourceFile("screen.ts", source, { overwrite: true });
  return file
    .getDescendantsOfKind(SyntaxKind.PropertySignature)
    .filter((property) => property.hasQuestionToken())
    .map((property) => ({
      owner: property.getFirstAncestorByKind(SyntaxKind.TypeAliasDeclaration)?.getName() ?? "",
      name: property.getName(),
    }));
}

function newScreenOptions(
  before: readonly ScreenOption[],
  after: readonly ScreenOption[],
): ScreenOption[] {
  const owned = new Set(before.map((option) => `${option.owner}.${option.name}`));
  const declarations = (options: readonly ScreenOption[], name: string): number =>
    options.filter((option) => option.name === name).length;
  return after.filter(
    (option) =>
      !owned.has(`${option.owner}.${option.name}`) &&
      declarations(after, option.name) > declarations(before, option.name),
  );
}

function git(repoRoot: string, args: readonly string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd: repoRoot, env: gitEnv() });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString().trim()}`);
  }
  return result.stdout.toString();
}

const linesOf = (output: string): string[] => output.split("\n").filter(Boolean);

export function findUnexplainedScreenOptions(repoRoot: string, diffBase: string): string[] {
  const base = git(repoRoot, ["merge-base", "HEAD", diffBase]).trim();
  const before = linesOf(git(repoRoot, ["ls-tree", "--name-only", base, `${TYPES_DIR}/`]))
    .filter((path) => SCREEN_FILE_RE.test(path.slice(TYPES_DIR.length + 1)))
    .flatMap((path) => screenOptionsOf(git(repoRoot, ["show", `${base}:${path}`])));
  const after = readdirSync(join(repoRoot, TYPES_DIR))
    .filter((name) => SCREEN_FILE_RE.test(name))
    .flatMap((name) => screenOptionsOf(readFileSync(join(repoRoot, TYPES_DIR, name), "utf8")));
  const added = newScreenOptions(before, after);
  if (added.length === 0) return [];

  const branchFiles = [
    ...linesOf(git(repoRoot, ["diff", "--name-only", base])),
    ...linesOf(git(repoRoot, ["ls-files", "--others", "--exclude-standard"])),
  ];
  const explained = branchFiles.some(
    (path) =>
      CHANGESET_RE.test(path) &&
      existsSync(join(repoRoot, path)) &&
      REASON_RE.test(readFileSync(join(repoRoot, path), "utf8")),
  );
  if (explained) return [];

  return added.map((option) => `${option.owner}.${option.name}`);
}

if (import.meta.main) {
  // The version pull request consumes the changeset, so on a release line the reason is gone after the merge.
  if (process.env["GITHUB_EVENT_NAME"] === "push") process.exit(0);
  const findings = findUnexplainedScreenOptions(
    join(import.meta.dir, ".."),
    `origin/${process.env["GITHUB_BASE_REF"] || "main"}`,
  );
  if (findings.length === 0) {
    console.log("  ✓ guard-new-screen-options");
    process.exit(0);
  }
  console.error(`  ✗ guard-new-screen-options (${findings.length} new screen option(s) without a reason)`);
  for (const finding of findings) console.error(`    ${finding}`);
  console.error(
    "    A new design replaces the old version for every app instead of becoming an option next to it.\n" +
      "    If both versions are right depending on the content, add to a changeset of this branch the line\n" +
      "    Existing options: <why it replaces nothing and no existing option is enough>",
  );
  process.exit(1);
}
