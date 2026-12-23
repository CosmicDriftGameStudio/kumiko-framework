import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  assembleModel,
  FALLBACK_GROUP_ID,
  type FlowChapter,
  type Group,
  type LocaleText,
  type MatrixShots,
  type Model,
  type ScreenRef,
  type Step,
  VIEWPORTS,
} from "./chapters";
import { chromeFor } from "./chrome";
import type { HandbuchConfig, ScreensModuleConfig } from "./config";
import { discoverFlowShots, prettifySlug } from "./flows";
import {
  buildUiIndex,
  collectSourceUiStrings,
  collectUiStrings,
  collectYamlUiStrings,
  findMissingUiTerms,
} from "./uistrings";

const PROCESS_GROUP_ID = "aufgaben";
export const PROCESS_ID_PREFIX = "prozess-";

const LIGHT_THEME_DIR = "default-light";
const LOCAL_IMAGE_REF = /\.(png|jpe?g|webp|gif|svg)$/i;

function unquote(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "");
}

export function parseFrontmatter(raw: string): {
  data: Record<string, string>;
  body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const block = match?.[1];
  const body = match?.[2];
  if (block === undefined || body === undefined) return { data: {}, body: raw };
  const data: Record<string, string> = {};
  for (const line of block.split(/\r?\n/)) {
    const pair = line.match(/^([a-zA-Z][a-zA-Z-]*):\s*(?!\s)(.*)$/);
    const key = pair?.[1];
    const value = pair?.[2];
    if (key !== undefined && value !== undefined) data[key] = unquote(value);
  }
  return { data, body };
}

export function parseList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.replace(/^\[/, "").replace(/\]$/, "").split(",").map(unquote).filter(Boolean);
}

// Inline `key: [a, b]` or a YAML block list; parseFrontmatter only keeps single-line values.
export function parseFrontmatterList(raw: string, key: string): string[] {
  const block = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
  if (block === undefined) return [];
  const lines = block.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (start === -1) return [];
  const inline = (lines[start] ?? "").slice(key.length + 1).trim();
  if (inline) return parseList(inline);
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const item = line.match(/^\s*-\s+(?!\s)(.*)$/)?.[1];
    if (item === undefined) break;
    items.push(unquote(item));
  }
  return items;
}

export function stripLeadingHeading(body: string): string {
  const lines = body.split(/\r?\n/);
  let index = 0;
  while (index < lines.length && (lines[index] ?? "").trim() === "") index++;
  if (index < lines.length && /^#\s+/.test(lines[index] ?? "")) {
    lines.splice(index, 1);
    while (index < lines.length && (lines[index] ?? "").trim() === "") lines.splice(index, 1);
  }
  return lines.join("\n");
}

export function isLocalImageRef(href: string): boolean {
  return (
    !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href) && LOCAL_IMAGE_REF.test(href.split(/[?#]/)[0] ?? "")
  );
}

export function localImageRefs(body: string): string[] {
  const matches = body.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?![^)\s])[^)]*\)/g);
  const hrefs = Array.from(matches, (match) => match[1] ?? "").filter(isLocalImageRef);
  return [...new Set(hrefs)];
}

export function resolveImagePath(dir: string, href: string): string {
  return resolve(dir, decodeURI(href.split(/[?#]/)[0] ?? href));
}

export function readTexts(textsRoot: string): Map<string, LocaleText & { id: string }> {
  const texts = new Map<string, LocaleText & { id: string }>();
  if (!existsSync(textsRoot)) return texts;
  for (const file of readdirSync(textsRoot)
    .filter((name) => name.endsWith(".md"))
    .sort()) {
    const raw = readFileSync(join(textsRoot, file), "utf8");
    const { data, body } = parseFrontmatter(raw);
    const id = data["screenId"] || basename(file, ".md");
    const bodyMd = stripLeadingHeading(body);
    texts.set(id, {
      id,
      title: data["titel"] || id,
      bodyMd,
      dir: textsRoot,
      gruppe: data["gruppe"] || undefined,
      start: data["start"] || undefined,
      prozesse: parseList(data["prozesse"]),
      questions: parseFrontmatterList(raw, "fragen"),
      screens: parseFrontmatterList(raw, "masken"),
      uiIgnore: parseList(data["ui-ignore"]),
      staleTerms: [],
      missingImages: localImageRefs(bodyMd).filter(
        (href) => !existsSync(resolveImagePath(textsRoot, href)),
      ),
    });
  }
  return texts;
}

export function discoverMatrix(
  shotsDir: string,
  locales: readonly string[],
): Map<string, Map<string, MatrixShots>> {
  const matrix = new Map<string, Map<string, MatrixShots>>();
  if (!existsSync(shotsDir)) return matrix;
  for (const entry of readdirSync(shotsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const perLocale = new Map<string, MatrixShots>();
    for (const locale of locales) {
      const shots: MatrixShots = {};
      for (const viewport of VIEWPORTS) {
        const file = join(shotsDir, entry.name, locale, LIGHT_THEME_DIR, `${viewport}.png`);
        if (existsSync(file)) shots[viewport] = file;
      }
      if (Object.keys(shots).length > 0) perLocale.set(locale, shots);
    }
    if (perLocale.size > 0) matrix.set(entry.name, perLocale);
  }
  return matrix;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function loadScreensModule(
  rootDir: string,
  repo: string,
  source: ScreensModuleConfig,
): Promise<ScreenRef[]> {
  const modulePath = resolve(rootDir, repo, source.path);
  const loaded: unknown = await import(pathToFileURL(modulePath).href);
  const list = isRecord(loaded) ? loaded[source.export] : undefined;
  if (!Array.isArray(list)) {
    throw new Error(`${modulePath}: export "${source.export}" is not an array`);
  }
  return list.map((entry: unknown, index) => {
    if (!isRecord(entry) || typeof entry[source.idKey] !== "string") {
      throw new Error(`${modulePath}: ${source.export}[${index}] has no string "${source.idKey}"`);
    }
    const title = entry[source.titleKey];
    const group = entry[source.groupKey];
    return {
      id: String(entry[source.idKey]),
      title: typeof title === "string" ? title : undefined,
      group: typeof group === "string" ? group : undefined,
    };
  });
}

export type BuildModelOptions = {
  rootDir: string;
  shotsDir?: string;
  textsDir?: string;
  flowShotsDir?: string;
  flowTextsDir?: string;
  screens?: ScreenRef[];
};

type FlowSource = NonNullable<HandbuchConfig["flowSources"]>[number];

function flowChaptersOf(
  config: HandbuchConfig,
  source: FlowSource,
  flows: Map<string, Step[]>,
): FlowChapter[] {
  const tr = config.translations?.[config.defaultLocale];
  return [...flows].flatMap(([flow, untitledSteps]): FlowChapter[] => {
    const steps = untitledSteps.map((step) => ({
      ...step,
      label: tr?.steps[step.slug] ?? step.label,
    }));
    if (source.pageFlows.includes(flow)) {
      return steps.map((step) => ({
        ref: { id: `web-seite-${step.slug}`, title: step.label, group: source.pageGroup.id },
        shots: step.shots,
      }));
    }
    const title = tr?.flows[flow] ?? source.flowTitles[flow] ?? prettifySlug(flow);
    return [{ ref: { id: `web-ablauf-${flow}`, title, group: source.flowGroup.id }, steps }];
  });
}

/** Adds the flow sources' texts to textsByLocale and returns their chapters. */
function collectFlowSources(
  config: HandbuchConfig,
  options: BuildModelOptions,
  textsByLocale: Map<string, Map<string, LocaleText>>,
): FlowChapter[] {
  return (config.flowSources ?? []).flatMap((source) => {
    const sourceRepo = resolve(options.rootDir, source.repo);
    const sourceTexts = readTextsByLocale(config.locales, {
      overrideDir: options.flowTextsDir,
      repoDir: sourceRepo,
      textsDir: source.textsDir,
    });
    if (source.uiStringsByLocale || source.uiStringFiles) {
      const strings = collectYamlUiStrings(sourceRepo, source.uiStringsByLocale ?? {});
      const inline = collectSourceUiStrings(sourceRepo, source.uiStringFiles ?? [], config.locales);
      for (const [locale, values] of inline)
        strings.set(locale, [...(strings.get(locale) ?? []), ...values]);
      applyStaleTerms(sourceTexts, strings);
    }
    for (const [locale, texts] of sourceTexts) {
      for (const [id, text] of texts) textsByLocale.get(locale)?.set(id, text);
    }
    const flowRoot = options.flowShotsDir ?? resolveIfSet(options.rootDir, source.shotsDir);
    const flows = flowRoot
      ? discoverFlowShots(flowRoot, config.locales)
      : new Map<string, Step[]>();
    return flowChaptersOf(config, source, flows);
  });
}

function resolveIfSet(rootDir: string, dir: string | undefined): string | undefined {
  return dir ? resolve(rootDir, dir) : undefined;
}

function readTextsByLocale(
  locales: readonly string[],
  from: { overrideDir: string | undefined; repoDir: string; textsDir: string },
): Map<string, Map<string, LocaleText>> {
  return new Map(
    locales.map((locale) => [
      locale,
      readTexts(
        from.overrideDir
          ? join(from.overrideDir, locale)
          : join(from.repoDir, from.textsDir.replace("{locale}", locale)),
      ),
    ]),
  );
}

function applyStaleTerms(
  byLocale: Map<string, Map<string, LocaleText>>,
  uiStrings: Map<string, string[]>,
): void {
  const uiIndex = buildUiIndex(uiStrings);
  for (const [locale, texts] of byLocale) {
    for (const text of texts.values()) {
      text.staleTerms = findMissingUiTerms(text.bodyMd, locale, uiIndex, text.uiIgnore);
    }
  }
}

function mergeProcessTexts(
  config: HandbuchConfig,
  repoDir: string,
  textsByLocale: Map<string, Map<string, LocaleText>>,
): Set<string> {
  const processIds = new Set<string>();
  const processTextsDir = config.processTextsDir;
  if (!processTextsDir) return processIds;
  for (const locale of config.locales) {
    const texts = readTexts(join(repoDir, processTextsDir.replace("{locale}", locale)));
    for (const [rawId, text] of texts) {
      // Prefixed so a process page never shares an id with a screen chapter.
      const id = `${PROCESS_ID_PREFIX}${rawId}`;
      const prefixed = { ...text, id, gruppe: PROCESS_GROUP_ID };
      textsByLocale.get(locale)?.set(id, prefixed);
      processIds.add(id);
    }
  }
  return processIds;
}

export async function buildModel(
  config: HandbuchConfig,
  options: BuildModelOptions,
): Promise<Model> {
  const repoDir = resolve(options.rootDir, config.repo);
  const screens =
    options.screens ??
    config.screens ??
    (config.screensModule
      ? await loadScreensModule(options.rootDir, config.repo, config.screensModule)
      : []);

  const textsByLocale = readTextsByLocale(config.locales, {
    overrideDir: options.textsDir,
    repoDir,
    textsDir: config.textsDir,
  });
  const processIds = mergeProcessTexts(config, repoDir, textsByLocale);
  if (config.uiStrings || config.uiStringPackages) {
    applyStaleTerms(
      textsByLocale,
      collectUiStrings({
        repoDir,
        locales: config.locales,
        globs: config.uiStrings ?? [],
        packages: config.uiStringPackages ?? [],
      }),
    );
  }

  const flowChapters = collectFlowSources(config, options, textsByLocale);
  const shotsDir = options.shotsDir ?? resolveIfSet(options.rootDir, config.shotsDir);
  const matrix = shotsDir
    ? discoverMatrix(shotsDir, config.locales)
    : new Map<string, Map<string, MatrixShots>>();

  const chrome = chromeFor(config.defaultLocale);
  const processGroups: Group[] =
    processIds.size > 0 && !config.groups.some((group) => group.id === PROCESS_GROUP_ID)
      ? [{ id: PROCESS_GROUP_ID, label: chrome.processGroup }]
      : [];
  const flowGroups = (config.flowSources ?? []).flatMap((source) => [
    source.pageGroup,
    source.flowGroup,
  ]);
  const tr = config.translations?.[config.defaultLocale];
  const groups = [...config.groups, ...flowGroups, ...processGroups].map((group) => ({
    ...group,
    label: tr?.groups[group.id] ?? group.label,
  }));

  return assembleModel(config, {
    screens,
    flowChapters,
    textsByLocale,
    matrix,
    processIds,
    groups,
    fallbackGroup: { id: FALLBACK_GROUP_ID, label: chrome.fallbackGroup },
  });
}

export function inlineImageDest(locale: string, textsRoot: string, absSource: string): string {
  const relative = absSource.startsWith(`${textsRoot}/`)
    ? absSource.slice(textsRoot.length + 1)
    : `${basename(dirname(absSource))}/${basename(absSource)}`;
  return `shots/inline/${locale}/${relative.replace(/[^\w.-]+/g, "__").replace(/\.[^.]+$/, "")}.webp`;
}
