// Renders docs/reference/features-at-a-glance.md and the README block from the
// catalog and feature-manifest.json. Run through `bun run gen:agent-docs`.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FEATURE_CONSTRUCTORS } from "../packages/create-kumiko-app/src/feature-constructors";
import manifest from "../samples/apps/use-all-bundled/feature-manifest.json";
import {
  BASE_REQUIREMENTS,
  BUILT_IN,
  ENTERPRISE,
  EXPORT_NAMES,
  EXTRAS,
  type EnterpriseRow,
  type ExtraId,
  type FeatureRow,
  GROUPS,
  IMPORT_PATHS,
} from "./features-at-a-glance-catalog";

export const PAGE_PATH = "docs/reference/features-at-a-glance.md";
export const README_PATH = "README.md";
export const README_BEGIN = "<!-- features-at-a-glance:begin (generated, do not edit) -->";
export const README_END = "<!-- features-at-a-glance:end -->";

const DOCS_ORIGIN = "https://docs.kumiko.rocks";
const PAGE_URL = `${DOCS_ORIGIN}/en/features-at-a-glance/`;
const EVERY_APP =
  "screens from your schema for web, iOS and Android, tenant isolation, roles down to the field";
const FOOTNOTE_MARK = "\\*";
const BASE = new Intl.ListFormat("en-GB").format(BASE_REQUIREMENTS);
const FEATURE_COUNT = GROUPS.reduce((sum, group) => sum + group.rows.length, 0);
const BUNDLED_IMPORT_PREFIX = "@cosmicdrift/kumiko-bundled-features/";

export function slugOfHeading(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, "")
    .replace(/ /g, "-");
}

function table(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
}

function titleLink(row: { readonly title: string; readonly link: string }): string {
  return `[${row.title}](${DOCS_ORIGIN}${row.link})`;
}

function howToCell(row: FeatureRow | EnterpriseRow): string {
  const own = (section: string) => (row.link.startsWith(`/en/${section}/`) ? row.link : undefined);
  const links = { Guide: row.guide ?? own("guides"), Example: row.example ?? own("samples") };
  return Object.entries(links)
    .flatMap(([label, path]) => (path === undefined ? [] : [`[${label}](${DOCS_ORIGIN}${path})`]))
    .join(" · ");
}

function importOf(feature: string): { path: string; exportName: string | undefined } {
  const constructor = FEATURE_CONSTRUCTORS[feature];
  const path =
    constructor?.importPath ?? IMPORT_PATHS[feature] ?? `${BUNDLED_IMPORT_PREFIX}${feature}`;
  // Enterprise packages live in another repo, where no test here can verify a name.
  if (path.startsWith("@cosmicdriftgamestudio/")) return { path, exportName: undefined };
  const pascalName = feature.replace(/(?:^|-)(\w)/g, (_, letter: string) => letter.toUpperCase());
  const exportName =
    constructor?.exportName ?? EXPORT_NAMES[feature] ?? `create${pascalName}Feature`;
  return { path, exportName };
}

function importCell(features: readonly string[], note?: string): string {
  const lines = features.map((feature) => {
    const { path, exportName } = importOf(feature);
    const shown = `\`${path.replace(BUNDLED_IMPORT_PREFIX, "")}\``;
    return exportName === undefined ? shown : `\`${exportName}\` from ${shown}`;
  });
  return [...lines, ...(note === undefined ? [] : [note])].join("<br>") || "—";
}

const screenTypesByFeature: ReadonlyMap<string, readonly string[]> = new Map(
  manifest.features.map((feature) => [feature.name, feature.screenTypes]),
);

// A custom screen is hand-built for the web; only a feature's native/ folder gives it a phone version.
function uiCell(repoRoot: string, row: FeatureRow): string {
  const types = row.features.flatMap((name) => screenTypesByFeature.get(name) ?? []);
  if (types.length === 0) return "code only";
  const webOnly =
    types.every((type) => type === "custom") &&
    !row.features.some((name) =>
      existsSync(join(repoRoot, "packages/bundled-features/src", name, "native")),
    );
  return webOnly ? `screens ${FOOTNOTE_MARK}` : "screens";
}

type Section = {
  readonly title: string;
  /** Id of the group row on the page; the Enterprise rows link to their section instead. */
  readonly anchor: string | undefined;
  readonly icon: string;
  readonly rows: readonly (FeatureRow | EnterpriseRow)[];
};

const SECTIONS: readonly Section[] = [
  ...GROUPS.map(({ title, icon, rows }) => ({ title, anchor: slugOfHeading(title), icon, rows })),
  { title: "With an Enterprise licence", anchor: undefined, icon: "💼", rows: ENTERPRISE },
];

function overviewTable(repoRoot: string): string {
  const rows = SECTIONS.flatMap((section) => [
    // README and website link to these ids.
    [
      section.anchor === undefined
        ? `**[${section.title}](#enterprise)**`
        : `<a id="${section.anchor}"></a>**${section.title}**`,
      "",
      "",
      "",
      "",
    ],
    ...section.rows.map((row) => [
      titleLink(row),
      row.short,
      row.ui ?? uiCell(repoRoot, row),
      row.extrasNote ?? (row.extras.map((id) => EXTRAS[id].label).join(", ") || "—"),
      howToCell(row),
    ]),
  ]);
  return table(["Feature", "In short", "UI", "Extras", "How-to"], rows);
}

function packagesTable(): string {
  const rows = SECTIONS.flatMap((section) => [
    [`**${section.title}**`, ""],
    ...section.rows.map((row) => [titleLink(row), importCell(row.features, row.packagesNote)]),
  ]);
  return table(["Feature", "Import"], rows);
}

export function renderPage(repoRoot: string): string {
  const extraRows = Object.values(EXTRAS)
    .filter((extra) => extra.connectedBy.length > 0 || extra.connectedNote !== undefined)
    .map((extra) => [extra.label, extra.connectedNote ?? importCell(extra.connectedBy)]);
  const jumps = [
    ...GROUPS.map(
      ({ title }) => `[${title.replaceAll(" ", "&nbsp;")}](#${slugOfHeading(title)})`,
    ),
    "[Enterprise](#enterprise)",
  ];
  const parts = [
    [
      "---",
      "status: reference",
      "verified: 2026-12-27",
      'title: "Features at a glance"',
      "---",
    ].join("\n"),
    // The heading comes first: the docs site takes its title from a leading heading and drops it from the body.
    "# Features at a glance",
    "<!-- Generated by `bun run gen:agent-docs` from scripts/features-at-a-glance-catalog.ts and feature-manifest.json. Do not edit. -->",
    `${FEATURE_COUNT} MIT features in ${GROUPS.length} groups · ${ENTERPRISE.length} more with Enterprise. Every app runs on ${BASE}; "Extras" names only what a feature needs on top.`,
    `In every app: ${EVERY_APP}, a history of every change. [More](#built-into-every-app) · [What Kumiko leaves to you](${DOCS_ORIGIN}/en/concepts/limits-and-non-goals/)`,
    jumps.join(" · "),
    `**How-to** opens a step-by-step guide or a tested example. Everything else you can do with Kumiko: [All guides](${DOCS_ORIGIN}/en/guides/).`,
    `UI: **screens** = ready-made screens · **parts** = pieces for your own screens · **code only** = no UI, you call it from code · ${FOOTNOTE_MARK} opens on the web in the native app.`,
    overviewTable(repoRoot),
    `Native iOS and Android screens: [Native coverage](${DOCS_ORIGIN}/en/concepts/native-coverage/)`,
    "## Built into every app",
    table(
      ["Capability", "What you get"],
      BUILT_IN.map((row) => [
        titleLink(row),
        row.sentence.replaceAll("](/en/", `](${DOCS_ORIGIN}/en/`),
      ]),
    ),
    "## Switch a feature on",
    'You switch a feature on with one import and one entry in `features`. Some need a few values, listed on the feature\'s page: for example passkeys, two-step verification, the email and push channels, Stripe, S3 and plans. Data export and erasure needs your app name once mail is set up. The table under [Packages](#packages) names the function and the path for the import line; a short path is imported from `@cosmicdrift/kumiko-bundled-features/<name>`, a full path as written:',
    [
      "```ts illustration",
      'import { createLedgerFeature } from "@cosmicdrift/kumiko-bundled-features/ledger";',
      "",
      "features: [createLedgerFeature()],",
      "```",
    ].join("\n"),
    "Not every export is a `create…Feature()` function: some, such as the AI package's `aiFoundationFeature`, go into `features` without a call. `bun create kumiko-app` lets you pick from a list, adds what your picks require and writes the imports.",
    "A feature names the features it requires. If one is missing, the app stops at boot and names it. A service from the Extras column, such as Stripe, S3 or a model provider, comes through one more package: see [Extras and their packages](#extras-and-their-packages).",
    "## Packages",
    packagesTable(),
    "## Extras and their packages",
    "An extra reaches your app through one of these packages or options. You add a package like any other feature.",
    table(["Extra", "Import"], extraRows),
    "## Enterprise",
    "Everything else on this page is MIT. These need a Kumiko Enterprise licence.",
    table(
      ["Feature", "What you get"],
      ENTERPRISE.map((row) => [titleLink(row), row.sentence]),
    ),
  ];
  return `${parts.join("\n\n")}\n`;
}

const README_UI: Readonly<Record<string, string>> = {
  screens: "●",
  [`screens ${FOOTNOTE_MARK}`]: "● *",
  parts: "◐",
  "code only": "○",
};

// GitHub renders the README about 830px wide: a Markdown table has no cell that spans the
// row, so a group title would widen the first column and wrap nearly every row.
function readmeTable(repoRoot: string): string {
  const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  const cells = (tag: string, values: readonly string[]) =>
    `<tr>${values.map((value) => `<${tag}>${value}</${tag}>`).join("")}</tr>`;
  const rows = SECTIONS.flatMap(({ title, anchor, icon, rows: features }) => [
    // A heading is the only larger type GitHub keeps inside a table cell.
    `<tr><td colspan="4"><h3>${icon} <a href="${PAGE_URL}#${anchor ?? "enterprise"}">${escape(title)}</a></h3></td></tr>`,
    ...features.map((row) =>
      cells("td", [
        `<a href="${DOCS_ORIGIN}${row.link}">${escape(row.title)}</a>`,
        escape(row.short),
        README_UI[row.ui ?? uiCell(repoRoot, row)] ?? "",
        escape(
          // An empty cell, not a dash: a dash reads as "not included".
          row.extrasNote ?? row.extras.map((id) => EXTRAS[id].shortLabel ?? EXTRAS[id].label).join(", "),
        ),
      ]),
    ),
  ]);
  // The width keeps the Extras column from taking the room the In short column needs.
  const head = '<tr><th>Feature</th><th>In short</th><th>UI</th><th width="140">Extras</th></tr>';
  return ["<table>", head, ...rows, "</table>"].join("\n");
}

export function renderReadmeBlock(repoRoot: string): string {
  return [
    README_BEGIN,
    "",
    "## What's in the box",
    "",
    `Every app has ${EVERY_APP} and a history of every change. On top you switch on any of these ${FEATURE_COUNT} features, all MIT. Every app runs on ${BASE}; "Extras" names only what a feature needs on top, an empty cell means nothing else.`,
    "",
    "UI: ● ready-made screens · ◐ pieces for your own screens · ○ no screens, you call it from code · \\* opens on the web in the native app.",
    "",
    readmeTable(repoRoot),
    "",
    `Imports and packages for every row: [Features at a glance](${PAGE_URL}). What Kumiko leaves to you: [Limits and non-goals](${DOCS_ORIGIN}/en/concepts/limits-and-non-goals/). Native iOS and Android screens: [Native coverage](${DOCS_ORIGIN}/en/concepts/native-coverage/).`,
    "",
    README_END,
  ].join("\n");
}

export function replaceReadmeBlock(readme: string, repoRoot: string): string {
  const begin = readme.indexOf(README_BEGIN);
  const end = readme.indexOf(README_END);
  // A README without the markers has no block to keep current.
  if (begin === -1 && end === -1) return readme;
  if (begin === -1 || end < begin) {
    throw new Error(`${README_PATH}: markers "${README_BEGIN}" … "${README_END}" are incomplete or out of order`);
  }
  return readme.slice(0, begin) + renderReadmeBlock(repoRoot) + readme.slice(end + README_END.length);
}

export function writeFeaturesAtAGlance(repoRoot: string): void {
  writeFileSync(join(repoRoot, PAGE_PATH), renderPage(repoRoot), "utf-8");
  const readmePath = join(repoRoot, README_PATH);
  writeFileSync(readmePath, replaceReadmeBlock(readFileSync(readmePath, "utf-8"), repoRoot), "utf-8");
}
