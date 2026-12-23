#!/usr/bin/env bun
/**
 * Guard: a new optional screen option needs a stated reason. An option is new when its type did not have
 * it at the merge base and no screen type had that name with that type text, so moving one into a shared
 * type is free. A changeset added or changed on the branch then has to say
 * `Existing options: <why none of them is enough>`.
 *
 * Usage:
 *   bun scripts/guard-new-screen-options.ts
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gitEnv } from "@cosmicdrift/kumiko-guards";
import { Node, Project, SyntaxKind } from "ts-morph";

const TYPES_DIR = "packages/types/src";
const SCREEN_FILE_RE = /^screen.*\.ts$/;
const CHANGESET_RE = /^\.changeset\/(?!README\.md$)[^/]+\.md$/;
const REASON_RE = /^Existing options:[ \t]*\S/m;

type ScreenOption = {
  readonly owner: string;
  readonly name: string;
  readonly type: string;
  readonly optional: boolean;
  // A shared type states its value through a type parameter, so its text never matches the inline one.
  readonly generic: boolean;
};

const parser = new Project({ useInMemoryFileSystem: true, skipLoadingLibFiles: true });

export function screenOptionsOf(source: string): ScreenOption[] {
  const file = parser.createSourceFile("screen.ts", source, { overwrite: true });
  return file.getDescendantsOfKind(SyntaxKind.PropertySignature).map((property) => {
    const owner = property
      .getAncestors()
      .find((node) => Node.isTypeAliasDeclaration(node) || Node.isInterfaceDeclaration(node));
    const declaration =
      Node.isTypeAliasDeclaration(owner) || Node.isInterfaceDeclaration(owner) ? owner : undefined;
    const type = (property.getTypeNode()?.getText() ?? "").replace(/\s+/g, " ");
    return {
      owner: declaration?.getName() ?? "",
      name: property.getName(),
      type,
      optional: property.hasQuestionToken(),
      generic: declaration?.getTypeParameters().some((param) => param.getName() === type) ?? false,
    };
  });
}

export function newScreenOptions(
  before: readonly ScreenOption[],
  after: readonly ScreenOption[],
): ScreenOption[] {
  const owned = new Set(before.map((option) => `${option.owner}.${option.name}`));
  const typed = new Set(before.map((option) => `${option.name}:${option.type}`));
  const named = new Set(before.map((option) => option.name));
  return after.filter(
    (option) =>
      option.optional &&
      !owned.has(`${option.owner}.${option.name}`) &&
      !typed.has(`${option.name}:${option.type}`) &&
      !(option.generic && named.has(option.name)),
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

export function findUnexplainedScreenOptions(repoRoot: string): string[] {
  const base = git(repoRoot, ["merge-base", "HEAD", "origin/main"]).trim();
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
  const findings = findUnexplainedScreenOptions(join(import.meta.dir, ".."));
  if (findings.length === 0) {
    console.log("  ✓ guard-new-screen-options");
    process.exit(0);
  }
  console.error(`  ✗ guard-new-screen-options (${findings.length} new screen option(s) without a reason)`);
  for (const finding of findings) console.error(`    ${finding}`);
  console.error(
    "    Use an existing option, or add to a changeset of this branch the line\n" +
      "    Existing options: <why none of the existing ones is enough>",
  );
  process.exit(1);
}
