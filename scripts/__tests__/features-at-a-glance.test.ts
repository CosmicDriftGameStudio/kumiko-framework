import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import manifest from "../../samples/apps/use-all-bundled/feature-manifest.json";
import {
  BUILT_IN,
  ENTERPRISE,
  EXTRAS,
  type ExtraId,
  type FeatureRow,
  GROUPS,
  NOT_SHOWN,
} from "../features-at-a-glance-catalog";
import {
  PAGE_PATH,
  README_BEGIN,
  README_END,
  README_PATH,
  renderPage,
  renderReadmeBlock,
  replaceReadmeBlock,
  slugOfHeading,
} from "../gen-features-at-a-glance";

const REPO_ROOT = join(import.meta.dir, "../..");
const CATALOG = "scripts/features-at-a-glance-catalog.ts";

const requiresByFeature: ReadonlyMap<string, readonly string[]> = new Map(
  manifest.features.map((feature) => [feature.name, feature.requires]),
);
const rows: readonly FeatureRow[] = GROUPS.flatMap((group) => group.rows);
const extraIds = Object.keys(EXTRAS).filter((id): id is ExtraId => id in EXTRAS);
const page = renderPage(REPO_ROOT);

function dependencyClosure(features: readonly string[]): ReadonlySet<string> {
  const closure = new Set(features);
  for (const name of closure) {
    for (const required of requiresByFeature.get(name) ?? []) closure.add(required);
  }
  return closure;
}

describe("features at a glance", () => {
  test("every manifest feature is in exactly one row or in NOT_SHOWN", () => {
    const listed = [...rows.flatMap((row) => row.features), ...Object.keys(NOT_SHOWN)];
    const problems = [
      ...[...requiresByFeature.keys()]
        .filter((name) => !listed.includes(name))
        .map((name) => `${name}: add it to a row or to NOT_SHOWN in ${CATALOG}`),
      ...listed
        .filter((name) => !requiresByFeature.has(name))
        .map((name) => `${name}: not in feature-manifest.json, remove it from ${CATALOG}`),
      ...listed
        .filter((name, index) => listed.indexOf(name) !== index)
        .map((name) => `${name}: listed twice in ${CATALOG}, keep one entry`),
    ];
    expect(problems).toEqual([]);
  });

  test("every row names the extras its dependencies imply, or waives them", () => {
    const problems = rows.flatMap((row) => {
      const closure = dependencyClosure(row.features);
      return extraIds.flatMap((id) => {
        const cause = EXTRAS[id].impliedBy.find((name) => closure.has(name));
        const covered = row.extras.includes(id) || row.waivedExtras?.[id] !== undefined;
        if (cause === undefined || covered) return [];
        return [
          `row "${row.title}" (${row.features.join(", ")}) depends on ${cause}: add "${id}" to its extras, or to waivedExtras with the reason`,
        ];
      });
    });
    expect(problems).toEqual([]);
  });

  test("every package that connects an extra is in the manifest", () => {
    const problems = extraIds.flatMap((id) =>
      EXTRAS[id].connectedBy
        .filter((name) => !requiresByFeature.has(name))
        .map((name) => `${id}: connectedBy "${name}" is not in feature-manifest.json`),
    );
    expect(problems).toEqual([]);
  });

  test("every import line on the page names a real export", async () => {
    const pairs = [...page.matchAll(/`(\w+)` from `([^`]+)`/g)];
    const problems = await Promise.all(
      pairs.map(async ([, exportName = "", shown = ""]) => {
        const path = shown.startsWith("@") ? shown : `@cosmicdrift/kumiko-bundled-features/${shown}`;
        const from = join(REPO_ROOT, "packages/bundled-features");
        const module: object = await import(Bun.resolveSync(path, from));
        return exportName in module ? [] : [`${path} does not export ${exportName}`];
      }),
    );
    expect(pairs.length).toBeGreaterThan(rows.length);
    expect(problems.flat()).toEqual([]);
  });

  test("a row marked as UI parts registers no screen", () => {
    const stale = rows.filter(
      (row) =>
        row.ui === "parts" &&
        manifest.features.some(
          (feature) => row.features.includes(feature.name) && feature.screenTypes.length > 0,
        ),
    );
    expect(stale.map((row) => `${row.title}: has screens now, remove ui: "parts"`)).toEqual([]);
  });

  test("every row has a docs link", () => {
    const unlinked = [...BUILT_IN, ...rows].filter((row) => !row.link.startsWith("/en/"));
    expect(unlinked.map((row) => `${row.title}: set link to its /en/ docs page`)).toEqual([]);
  });

  test("every example link is a recipe in this repo, every guide link a guides page", () => {
    const recipe = (path: string) => /^\/en\/(?:ai\/samples\/|samples\/recipes-)([a-z0-9-]+)\/$/.exec(path)?.[1];
    const problems = rows.flatMap(({ title, guide, example }) => [
      ...(guide === undefined || /^\/en\/(guides|ai)\/[a-z0-9-]+\/$/.test(guide) ? [] : [`${title}: ${guide}`]),
      ...(example === undefined || existsSync(join(REPO_ROOT, "samples/recipes", recipe(example) ?? "?"))
        ? []
        : [`${title}: ${example}`]),
    ]);
    expect(problems).toEqual([]);
  });

  test("every row has a short text that fits the overview table", () => {
    const problems = [...rows, ...ENTERPRISE]
      .filter(({ short }) => short.length > 48 || short.endsWith(".") || !/^\p{Ll}/u.test(short))
      .map(({ title }) => `${title}: short needs a lowercase start, no period, 48 characters`);
    expect(problems).toEqual([]);
  });

  test("the page opens with one table of all features, one row each under its group", () => {
    const [intro = ""] = page.split("\n## ");
    const lines = intro.split("\n");
    const groupRows = lines.filter((line) => /^\| (<a id=|\*\*\[)/.test(line));
    const featureRows = lines.filter((line) => line.startsWith("| ["));
    expect(groupRows).toHaveLength(GROUPS.length + 1);
    expect(featureRows.map((line) => line.slice(3, line.indexOf("]")))).toEqual(
      [...rows, ...ENTERPRISE].map((row) => row.title),
    );
  });

  test("the group anchors the README and website link to sit in the overview table", () => {
    const [intro = ""] = page.split("\n## ");
    const missing = GROUPS.filter(
      ({ title }) => !intro.includes(`| <a id="${slugOfHeading(title)}"></a>**${title}** |`),
    );
    expect(missing.map(({ title }) => title)).toEqual([]);
  });

  test("the head jumps to every group, and the sections follow the overview in order", () => {
    const [head = ""] = page.split("\n| Feature |");
    const missing = GROUPS.filter(
      ({ title }) => !head.includes(`[${title.replaceAll(" ", "&nbsp;")}](#${slugOfHeading(title)})`),
    );
    expect(missing.map(({ title }) => title)).toEqual([]);
    expect([...page.matchAll(/^## (.+)$/gm)].map((match) => match[1])).toEqual([
      "Built into every app",
      "Switch a feature on",
      "Packages",
      "Extras and their packages",
      "Enterprise",
    ]);
  });

  test("the Packages table lists every feature once, in the overview's order", () => {
    const [, section = ""] = page.split("\n## Packages\n");
    const [packages = ""] = section.split("\n## ");
    const titles = packages
      .split("\n")
      .filter((line) => line.startsWith("| ") && !line.startsWith("| **"))
      .slice(2)
      .map((line) => /^\| \[(.+?)\]\(https:/.exec(line)?.[1]);
    expect(titles).toEqual([...rows, ...ENTERPRISE].map((row) => row.title));
  });

  test("the README table has one row per feature under its group", () => {
    const block = renderReadmeBlock(REPO_ROOT);
    const listed = [...GROUPS.flatMap((group) => group.rows), ...ENTERPRISE];
    expect(block.match(/<tr>/g)).toHaveLength(1 + GROUPS.length + 1 + listed.length);
    for (const row of listed) expect(block).toContain(`>${row.title}</a>`);
  });

  test("the README block is replaced between its markers and left out without them", () => {
    const stale = `intro\n${README_BEGIN}\nold\n${README_END}\noutro`;
    expect(replaceReadmeBlock(stale, REPO_ROOT)).toBe(`intro\n${renderReadmeBlock(REPO_ROOT)}\noutro`);
    expect(replaceReadmeBlock("no markers", REPO_ROOT)).toBe("no markers");
    for (const broken of [README_BEGIN, README_END, `${README_END}\n${README_BEGIN}`]) {
      expect(() => replaceReadmeBlock(broken, REPO_ROOT)).toThrow("README.md");
    }
  });

  test("the committed page and README block are up to date (bun run gen:agent-docs)", () => {
    expect(readFileSync(join(REPO_ROOT, PAGE_PATH), "utf-8")).toBe(page);
    const readme = readFileSync(join(REPO_ROOT, README_PATH), "utf-8");
    expect(readme).toBe(replaceReadmeBlock(readme, REPO_ROOT));
  });
});
