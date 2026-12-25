#!/usr/bin/env bun
// ai-packages-scope — eight packages moved from @cosmicdriftgamestudio to @cosmicdrift. Rewrites
// JS/TS string literals, CSS @import/@source lines and package.json dependency keys.
//
// Usage:
//   bun scripts/codemod/ai-packages-scope.ts <targetDir...> [--check | --dry-run | --write] [--no-format]
// Without a mode flag it writes (kumiko-upgrade --apply calls it that way). --check exits 1
// while any rewritable or manual site is left; --dry-run only reports.

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { Node, Project, type PropertyAssignment, SyntaxKind } from "ts-morph";
import {
  applyEdits,
  type CodemodResult,
  runCodemodCli,
  type SiteLists,
  type TextEdit,
} from "./codemod-support.ts";

const OLD_SCOPE = "@cosmicdriftgamestudio/";
const NEW_SCOPE = "@cosmicdrift/";
const FRAMEWORK_PACKAGE = `${NEW_SCOPE}kumiko-framework`;
const MOVED_NAMES = [
  "ai-foundation",
  "ai-agent",
  "ai-tasks",
  "ai-pipeline",
  "ai-provider-anthropic",
  "ai-provider-openai-compat",
  "prompt-store",
  "oauth-server",
]
  .map((name) => `kumiko-${name}`)
  .join("|");

const EXACT_SPECIFIER = new RegExp(`^${OLD_SCOPE}(?:${MOVED_NAMES})(?:/.*)?$`);
// The lookahead keeps longer package names such as kumiko-ai-agent-extra out.
const MENTION = new RegExp(`${OLD_SCOPE}(?=(?:${MOVED_NAMES})(?![\\w-]|\\.\\w))`, "g");
const CSS_DIRECTIVE_LINE = /^[ \t]*@(?:import|source)\b.*$/gm;

const DEPENDENCY_SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
  "overrides",
];

const renamed = (name: string): string => NEW_SCOPE + name.slice(OLD_SCOPE.length);

const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;

function frameworkVersionOfManifest(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    // An unreadable manifest on the way up must not abort the run; the next one may have the version.
    return undefined;
  }
  return DEPENDENCY_SECTIONS.map((section) =>
    propertyOf(propertyOf(manifest, section), FRAMEWORK_PACKAGE),
  ).find((version) => typeof version === "string");
}

// Workspace packages often leave the framework to a manifest further up. The search ends at the
// target directory: what lies above it is not part of the app.
function inheritedFrameworkVersion(
  filePath: string,
  targets: readonly string[],
): string | undefined {
  const isInTarget = (dir: string) =>
    targets.some((target) => relative(target, dir).split(sep)[0] !== "..");
  for (let dir = dirname(dirname(filePath)); isInTarget(dir); dir = dirname(dir)) {
    const version = frameworkVersionOfManifest(join(dir, "package.json"));
    if (version !== undefined) return version;
    if (dir === dirname(dir)) break;
  }
  return undefined;
}

function lineAt(source: string, index: number): number {
  return source.slice(0, index).split("\n").length;
}

function parse(source: string, filePath: string) {
  const project = new Project({
    useInMemoryFileSystem: true,
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  });
  return project.createSourceFile(filePath, source, { overwrite: true });
}

function rewriteScript(source: string, filePath: string, sites: SiteLists): string {
  const edits: TextEdit[] = [];
  parse(source, filePath).forEachDescendant((node) => {
    if (!Node.isStringLiteral(node) && !Node.isNoSubstitutionTemplateLiteral(node)) return;
    const current = node.getLiteralValue();
    if (!EXACT_SPECIFIER.test(current)) return;
    const next = renamed(current);
    sites.rewrites.push({
      file: filePath,
      line: node.getStartLineNumber(),
      description: `${current} -> ${next}`,
    });
    edits.push({ start: node.getStart() + 1, end: node.getEnd() - 1, text: next });
  });
  return applyEdits(source, edits);
}

function rewriteCss(source: string, filePath: string, sites: SiteLists): string {
  return source.replace(CSS_DIRECTIVE_LINE, (directive: string, offset: number) => {
    const next = directive.replace(MENTION, NEW_SCOPE);
    if (next !== directive) {
      sites.rewrites.push({
        file: filePath,
        line: lineAt(source, offset),
        description: `${directive.trim()} -> ${next.trim()}`,
      });
    }
    return next;
  });
}

interface DependencyEntry {
  readonly key: string;
  readonly node: PropertyAssignment;
}

function entriesOf(node: Node | undefined): DependencyEntry[] {
  if (node === undefined || !Node.isObjectLiteralExpression(node)) return [];
  return node.getProperties().flatMap((property) => {
    if (!Node.isPropertyAssignment(property)) return [];
    const name = property.getNameNode();
    return Node.isStringLiteral(name) ? [{ key: name.getLiteralValue(), node: property }] : [];
  });
}

function rewritePackageJson(
  source: string,
  filePath: string,
  sites: SiteLists,
  inheritedVersion: string | undefined,
): string {
  // Parsed as a parenthesized expression so that only the touched sections are re-rendered and the
  // rest of the file keeps its formatting; every offset is shifted by the "(".
  const root = parse(`(${source})`, "package-json.ts")
    .getStatements()[0]
    ?.asKind(SyntaxKind.ExpressionStatement)
    ?.getExpression()
    .asKind(SyntaxKind.ParenthesizedExpression)
    ?.getExpression();
  const sections = entriesOf(root)
    .filter((section) => DEPENDENCY_SECTIONS.includes(section.key))
    .map((section) => ({
      name: section.key,
      value: section.node.getInitializerOrThrow(),
      entries: entriesOf(section.node.getInitializer()),
    }));
  const frameworkVersionIn = (entries: readonly DependencyEntry[]) =>
    entries
      .find((entry) => entry.key === FRAMEWORK_PACKAGE)
      ?.node.getInitializer()
      ?.asKind(SyntaxKind.StringLiteral)
      ?.getText();
  const fileVersion =
    sections
      .map((section) => frameworkVersionIn(section.entries))
      .find((version) => version !== undefined) ??
    (inheritedVersion === undefined ? undefined : JSON.stringify(inheritedVersion));

  const edits: TextEdit[] = [];
  for (const section of sections) {
    const moved = section.entries.filter(
      (entry) => entry.key.startsWith(OLD_SCOPE) && EXACT_SPECIFIER.test(entry.key),
    );
    if (moved.length === 0) continue;
    const version = frameworkVersionIn(section.entries) ?? fileVersion;
    const rendered = new Map(section.entries.map((entry) => [entry.key, entry.node.getText()]));
    for (const { key, node } of moved) {
      const next = renamed(key);
      const line = node.getStartLineNumber();
      sites.rewrites.push({
        file: filePath,
        line,
        description: `${section.name}: ${key} -> ${next}`,
      });
      rendered.delete(key);
      // An entry already listed under the new name wins; a second key would be invalid.
      if (rendered.has(next)) continue;
      const initializer = node.getInitializerOrThrow();
      const takesVersion = Node.isStringLiteral(initializer) && version !== undefined;
      if (!takesVersion) {
        sites.manual.push({
          file: filePath,
          line,
          description: `${section.name}: ${next} keeps its old version (no ${FRAMEWORK_PACKAGE} version to copy); set it by hand`,
        });
      }
      rendered.set(next, `"${next}": ${takesVersion ? version : initializer.getText()}`);
    }
    const text = section.value.getText();
    const open = /^\{\s*/.exec(text)?.[0] ?? "{";
    const close = /(?<!\s)\s*\}$/.exec(text)?.[0] ?? "}";
    const separator = open === "{" ? ", " : `,${open.slice(1)}`;
    const body = [...rendered.keys()]
      .sort(compareByCodepoint)
      .map((key) => rendered.get(key))
      .join(separator);
    edits.push({
      start: section.value.getStart() - 1,
      end: section.value.getEnd() - 1,
      text: `${open}${body}${close}`,
    });
  }
  return applyEdits(source, edits);
}

function rewriteByFileKind(
  source: string,
  filePath: string,
  sites: SiteLists,
  targets: readonly string[],
): string {
  if (basename(filePath) === "package.json") {
    return rewritePackageJson(
      source,
      filePath,
      sites,
      inheritedFrameworkVersion(filePath, targets),
    );
  }
  if (filePath.endsWith(".css")) return rewriteCss(source, filePath, sites);
  if (SCRIPT_FILE.test(filePath)) return rewriteScript(source, filePath, sites);
  return source;
}

export function transformAiPackagesScopeSource(
  source: string,
  filePath = "source.ts",
  targets: readonly string[] = [],
): CodemodResult {
  const sites: SiteLists = { rewrites: [], manual: [] };
  if (!source.includes(`${OLD_SCOPE}kumiko-`)) return { output: source, ...sites };
  const output = rewriteByFileKind(source, filePath, sites, targets);
  for (const mention of output.matchAll(MENTION)) {
    sites.manual.push({
      file: filePath,
      line: lineAt(output, mention.index),
      description: "old package name left in place; rename it by hand",
    });
  }
  return { output, ...sites };
}

export function aiPackagesScopeCodemod(argv: readonly string[]) {
  const targets = argv.filter((arg) => !arg.startsWith("--")).map((arg) => resolve(arg));
  return {
    name: "ai-packages-scope",
    transform: (source: string, filePath: string) =>
      transformAiPackagesScopeSource(source, filePath, targets),
    isSkippedPath: () => false,
    extraExtensions: [
      ".js",
      ".jsx",
      ".mjs",
      ".cjs",
      ".mts",
      ".cts",
      ".d.ts",
      ".css",
      "package.json",
    ],
  };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  await runCodemodCli(aiPackagesScopeCodemod(argv), argv);
}
