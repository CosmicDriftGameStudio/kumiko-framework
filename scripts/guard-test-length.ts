#!/usr/bin/env bun
/**
 * Guard: a pull request may not add long tests. Every test file has a budget: a fixed part for its setup
 * plus a part per test case, rows of `test.each` count as cases. A new file stays inside the budget, a
 * changed file may not exceed it further than it did at the merge base, both with a small tolerance.
 * Imports, comments and blank lines are free.
 *
 * Usage:
 *   bun scripts/guard-test-length.ts
 *
 * Exit 1 on violations, 0 when clean. Opt-out: `// kumiko-lint-ignore-file test-length <reason>`.
 */

import { join } from "node:path";
import { gitEnv } from "@cosmicdrift/kumiko-guards";
import { type Identifier, Node, Project, type SourceFile, SyntaxKind } from "ts-morph";
import {
  canonicalCalleeText,
  declarationBaseCallee,
  TEST_CASE_CALLEE,
  testFrameworkAliases,
} from "../packages/guards/src/_lib/test-callee";

type TestKind = "unit" | "dom" | "integration";

export const TEST_LINE_BUDGETS: Readonly<Record<TestKind, { readonly setup: number; readonly perCase: number }>> = {
  unit: { setup: 20, perCase: 10 },
  dom: { setup: 30, perCase: 15 },
  integration: { setup: 60, perCase: 20 },
};

// Overshoots this small were half of the hits in 60 real changes and 9 % of the surplus lines.
export const TOLERATED_LINES = 10;
const UNREADABLE_TABLE_ROWS = 3;
const parser = new Project({
  useInMemoryFileSystem: true,
  skipFileDependencyResolution: true,
  skipLoadingLibFiles: true,
});
const TEST_FILE_RE = /\.test\.tsx?$/;
const OPT_OUT_RE = /^[ \t]*\/\/ kumiko-lint-ignore-file test-length \S/m;

function kindOf(path: string): TestKind {
  if (path.includes(".integration.")) return "integration";
  return path.endsWith(".tsx") ? "dom" : "unit";
}

function unwrap(node: Node | undefined): Node | undefined {
  if (Node.isAsExpression(node) || Node.isSatisfiesExpression(node) || Node.isParenthesizedExpression(node)) {
    return unwrap(node.getExpression());
  }
  return node;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function tableRows(sf: SourceFile, table: Node | undefined): number {
  const rows = unwrap(table);
  if (Node.isIdentifier(rows)) return sumOfValues(sf, rows, tableRows);
  if (Node.isArrayLiteralExpression(rows)) {
    return sum(rows.getElements().map((row) => (Node.isSpreadElement(row) ? tableRows(sf, row.getExpression()) : 1)));
  }
  const entries = objectOfEntries(rows);
  return entries === undefined ? UNREADABLE_TABLE_ROWS : objectKeys(sf, entries);
}

function objectKeys(sf: SourceFile, object: Node | undefined): number {
  const value = unwrap(object);
  if (Node.isIdentifier(value)) return sumOfValues(sf, value, objectKeys);
  if (!Node.isObjectLiteralExpression(value)) return UNREADABLE_TABLE_ROWS;
  return sum(value.getProperties().map((key) => (Node.isSpreadAssignment(key) ? objectKeys(sf, key.getExpression()) : 1)));
}

function objectOfEntries(node: Node | undefined): Node | undefined {
  if (!Node.isCallExpression(node) || node.getExpression().getText() !== "Object.entries") return undefined;
  return unwrap(node.getArguments()[0]);
}

function sumOfValues(sf: SourceFile, name: Identifier, count: (sf: SourceFile, value: Node | undefined) => number): number {
  const declared = sf.getVariableDeclaration(name.getText());
  if (declared) return count(sf, declared.getInitializer());
  const values = valuesFromHelperCalls(sf, name) ?? valuesFromOuterTable(name);
  return values === undefined ? UNREADABLE_TABLE_ROWS : sum(values.map((value) => count(sf, value)));
}

/** `test.each(rows)` inside a helper of the same file: the rows stand where the helper is called. */
function valuesFromHelperCalls(sf: SourceFile, rows: Identifier): readonly (Node | undefined)[] | undefined {
  for (const helper of sf.getFunctions()) {
    const position = helper.getParameters().findIndex((parameter) => parameter.getName() === rows.getText());
    if (position < 0 || !rows.getAncestors().includes(helper)) continue;
    return sf
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .filter((call) => call.getExpression().getText() === helper.getName() && !call.getAncestors().includes(helper))
      .map((call) => call.getArguments()[position]);
  }
  return undefined;
}

/** `describe.each(Object.entries({ rule: rows }))(name, (rule, rows) => …)`: the rows stand in the outer table. */
function valuesFromOuterTable(rows: Identifier): readonly (Node | undefined)[] | undefined {
  for (const callback of rows.getAncestors().filter(Node.isArrowFunction)) {
    const position = callback.getParameters().findIndex((parameter) => parameter.getName() === rows.getText());
    if (position < 0) continue;
    const table = callback.getParent();
    const each = Node.isCallExpression(table) ? table.getExpression() : undefined;
    if (position !== 1 || !Node.isCallExpression(each) || !each.getExpression().getText().endsWith(".each")) return undefined;
    const object = objectOfEntries(unwrap(each.getArguments()[0]));
    if (!Node.isObjectLiteralExpression(object)) return undefined;
    return object.getProperties().map((key) => (Node.isPropertyAssignment(key) ? key.getInitializer() : undefined));
  }
  return undefined;
}

function countCases(sf: SourceFile): number {
  const aliases = testFrameworkAliases(sf);
  let cases = 0;
  sf.forEachDescendant((node) => {
    if (!Node.isCallExpression(node)) return;
    const parent = node.getParent();
    const isTableCall = Node.isCallExpression(parent) && parent.getExpression() === node;
    if (isTableCall) return;
    const callee = node.getExpression();
    const declaration = canonicalCalleeText(declarationBaseCallee(callee).getText(), aliases);
    if (!TEST_CASE_CALLEE.test(declaration)) return;
    const isTable = Node.isCallExpression(callee) && declaration.endsWith(".each");
    cases += isTable ? tableRows(sf, callee.getArguments()[0]) : 1;
  });
  return cases;
}

function countCodeLines(sf: SourceFile): number {
  const importLines = new Set<number>();
  for (const decl of sf.getImportDeclarations()) {
    for (let line = decl.getStartLineNumber(); line <= decl.getEndLineNumber(); line++) importLines.add(line);
  }
  return sf
    .getFullText()
    .split("\n")
    .filter((text, index) => text.trim() !== "" && !/^\s*(\/\/|\/\*|\*)/.test(text) && !importLines.has(index + 1))
    .length;
}

/** Lines above the budget; 0 for a file inside it, without a case, or with an opt-out. */
export function linesOverBudget(path: string, text: string): number {
  if (OPT_OUT_RE.test(text)) return 0;
  const sf = parser.createSourceFile(path.endsWith("x") ? "/test.tsx" : "/test.ts", text, { overwrite: true });
  const cases = countCases(sf);
  if (cases === 0) return 0;
  const { setup, perCase } = TEST_LINE_BUDGETS[kindOf(path)];
  return Math.max(0, countCodeLines(sf) - setup - perCase * cases);
}

function git(repoRoot: string, args: readonly string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd: repoRoot, env: gitEnv() });
  if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.toString().trim()}`);
  return result.stdout.toString();
}

/** Reads `git diff --name-status -z -M`. A moved file is compared with its old path, so moving a long test is not a violation. */
export function changedTestFiles(nameStatus: string): readonly { readonly path: string; readonly before?: string }[] {
  const fields = nameStatus.split("\0");
  const changed: { path: string; before?: string }[] = [];
  for (let i = 0; i + 1 < fields.length; ) {
    const status = fields[i++] ?? "";
    const before = fields[i++] ?? "";
    const path = /^[RC]/.test(status) ? (fields[i++] ?? "") : before;
    if (!TEST_FILE_RE.test(path) || status === "D") continue;
    changed.push(status === "A" ? { path } : { path, before });
  }
  return changed;
}

export function findLongTests(repoRoot: string, diffBase: string): readonly string[] {
  const base = git(repoRoot, ["merge-base", diffBase, "HEAD"]).trim();
  const changed = changedTestFiles(git(repoRoot, ["diff", "--name-status", "-z", "-M", base, "HEAD"]));
  const violations: string[] = [];
  for (const { path, before } of changed) {
    const over = linesOverBudget(path, git(repoRoot, ["show", `HEAD:${path}`]));
    if (over <= TOLERATED_LINES) continue;
    const allowed = before === undefined ? 0 : linesOverBudget(before, git(repoRoot, ["show", `${base}:${before}`]));
    if (over > allowed + TOLERATED_LINES) violations.push(`${path}: ${over} lines over the budget${allowed > 0 ? ` (was ${allowed})` : ""}`);
  }
  return violations;
}

if (import.meta.main) {
  // A push to main carries only reviewed pull requests; one merged before this guard existed must not turn main red.
  if (process.env["GITHUB_EVENT_NAME"] === "push") process.exit(0);
  const repoRoot = join(import.meta.dir, "..");
  const violations = findLongTests(repoRoot, `origin/${process.env["GITHUB_BASE_REF"] || "main"}`);
  if (violations.length === 0) {
    console.log("  ✓ guard-test-length");
    process.exit(0);
  }
  console.error(`  ✗ guard-test-length (${violations.length} violation(s))`);
  for (const violation of violations) console.error(`    ${violation}`);
  console.error(
    "    → Cases with the same steps become rows of one `test.each`, setup comes from the shared helpers: docs/guides/testing-standard.md, section \"Short tests\".",
  );
  process.exit(1);
}
