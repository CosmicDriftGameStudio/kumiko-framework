// Which dropped exports are announced: breaking entries in the owning changes.json, or breaking
// blocks of the still open changesets.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";

export type PackageName = "framework" | "bundled-features";

export type ChangelogEntryShape = {
  readonly type: string;
  readonly version: string;
  readonly title?: string;
  readonly detail?: string;
};

function featureNameForBundledKey(key: string): string {
  const stripped = key.startsWith("./") ? key.slice(2) : key;
  return stripped.split("/")[0] ?? stripped;
}

export function owningChangelogPath(pkg: PackageName, key: string): string {
  if (pkg === "framework") return "packages/framework/src/changes.json";
  const feature = featureNameForBundledKey(key);
  return `packages/bundled-features/src/${feature}/changes.json`;
}

// Feature name as written in a changeset's kumiko-changes block.
export function changesetFeatureFor(pkg: PackageName, key: string): string {
  return pkg === "framework" ? "framework" : featureNameForBundledKey(key);
}

// Same semver precedence as the framework's compareVersions, without importing
// the framework: guards must stay installable on their own.
export function compareVersionsLocal(a: string, b: string): number {
  return Bun.semver.order(a, b);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Identifier boundaries, not substrings: `getUserById` must not cover a dropped `getUser`.
export function mentionsExportName(text: string, name: string): boolean {
  return new RegExp(`(?<![A-Za-z0-9_$])${escapeRegExp(name)}(?![A-Za-z0-9_$])`).test(text);
}

function everyNameMentioned(texts: readonly string[], names: readonly string[]): boolean {
  return names.every((name) => texts.some((text) => mentionsExportName(text, name)));
}

export function isCoveredByChangelog(
  entries: readonly ChangelogEntryShape[],
  asOfVersion: string,
  exportNames: readonly string[] = [],
): boolean {
  // >= not >: package.json only bumps at release, so the entry `kumiko changes
  // add` writes in the removing PR carries the SAME version as asOfVersion.
  // With exportNames, every dropped export must be named by some qualifying
  // entry, so a single breaking entry cannot blanket-cover unrelated drops.
  const qualifying = entries.filter(
    (e) => e.type === "breaking" && compareVersionsLocal(e.version, asOfVersion) >= 0,
  );
  if (qualifying.length === 0) return false;
  return everyNameMentioned(
    qualifying.map((e) => `${e.title ?? ""} ${e.detail ?? ""}`),
    exportNames,
  );
}

function toChangelogEntry(e: unknown): ChangelogEntryShape[] {
  if (!isPlainObject(e)) return [];
  const { type, version, title, detail } = e;
  if (typeof type !== "string" || typeof version !== "string") return [];
  return [
    {
      type,
      version,
      ...(typeof title === "string" ? { title } : {}),
      ...(typeof detail === "string" ? { detail } : {}),
    },
  ];
}

export function readChangelogEntries(absChangelogPath: string): ChangelogEntryShape[] {
  if (!existsSync(absChangelogPath)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(absChangelogPath, "utf-8"));
  } catch (e) {
    console.error(
      `  ${absChangelogPath}: changelog unreadable (${e instanceof Error ? e.message : String(e)}); its entries cannot cover a dropped export until the JSON is fixed.`,
    );
    return [];
  }
  return Array.isArray(raw) ? raw.flatMap(toChangelogEntry) : [];
}

type ChangesetParser = (markdown: string, source: string) => readonly unknown[];

function isChangesetParser(value: unknown): value is ChangesetParser {
  return typeof value === "function";
}

// The guards package does not depend on the framework package, but this guard
// only ever runs inside the framework repo, so the parser is loaded from there.
export async function loadChangesetParser(frameworkRootAbsPath: string): Promise<ChangesetParser> {
  const parserPath = join(
    frameworkRootAbsPath,
    "packages/framework/src/engine/changeset-changes.ts",
  );
  if (!existsSync(parserPath))
    throw new Error(
      `changeset parser not found: ${parserPath}. Run the guard from a complete kumiko-framework checkout.`,
    );
  const loaded: unknown = await import(pathToFileURL(parserPath).href);
  const parse = isPlainObject(loaded) ? loaded["parseChangesetChanges"] : undefined;
  if (!isChangesetParser(parse)) {
    throw new Error(
      `${parserPath} does not export parseChangesetChanges as a function. Export it from that file.`,
    );
  }
  return parse;
}

// Feature name → the text (title, detail, migration) of each of its open
// breaking changeset blocks.
export type PendingBreakingChanges = ReadonlyMap<string, readonly string[]>;

function textField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function breakingChangeOf(change: unknown): { feature: string; text: string } | undefined {
  if (!isPlainObject(change) || change["type"] !== "breaking") return undefined;
  const feature = change["feature"];
  if (typeof feature !== "string") return undefined;
  const text = ["title", "detail", "migration"].map((key) => textField(change, key)).join(" ");
  return { feature, text };
}

export function pendingBreakingChangesIn(
  changesetDir: string,
  parse: ChangesetParser,
): PendingBreakingChanges {
  const textsByFeature = new Map<string, string[]>();
  if (!existsSync(changesetDir)) return textsByFeature;
  for (const name of readdirSync(changesetDir).filter((n) => n.endsWith(".md"))) {
    const source = join(changesetDir, name);
    for (const change of parse(readFileSync(source, "utf-8"), source)) {
      const breaking = breakingChangeOf(change);
      if (breaking === undefined) continue;
      const texts = textsByFeature.get(breaking.feature) ?? [];
      texts.push(breaking.text);
      textsByFeature.set(breaking.feature, texts);
    }
  }
  return textsByFeature;
}

export async function loadPendingBreakingChanges(
  frameworkRootAbsPath: string,
): Promise<PendingBreakingChanges> {
  const parse = await loadChangesetParser(frameworkRootAbsPath);
  return pendingBreakingChangesIn(join(frameworkRootAbsPath, ".changeset"), parse);
}

// A feature-wide breaking block must not cover unrelated drops: every dropped
// export has to be named by some block of the feature.
export function isCoveredByPendingChangeset(
  pending: PendingBreakingChanges,
  feature: string,
  droppedNames: readonly string[],
): boolean {
  const texts = pending.get(feature) ?? [];
  return texts.length > 0 && everyNameMentioned(texts, droppedNames);
}

// A removed feature folder has no changes.json the release fold could write to,
// so its dropped exports are named by the breaking block of whichever feature
// took them over; every name must still be mentioned by one block.
export function pendingFeaturesFor(
  cwd: string,
  pkg: PackageName,
  key: string,
  pending: PendingBreakingChanges,
): readonly string[] {
  const feature = changesetFeatureFor(pkg, key);
  if (pkg === "framework") return [feature];
  if (existsSync(join(cwd, "packages/bundled-features/src", feature))) return [feature];
  return [...pending.keys()];
}
