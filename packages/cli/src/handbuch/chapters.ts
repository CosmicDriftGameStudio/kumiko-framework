// The handbook's chapters: their shape, the rules per chapter, and how they are grouped and ordered.

import type { HandbuchConfig } from "./config";

export const VIEWPORTS = ["desktop", "tablet", "mobile"] as const;
export type Viewport = (typeof VIEWPORTS)[number];

export const VIEWPORT_WIDTH: Record<Viewport, number> = {
  desktop: 1600,
  tablet: 1100,
  mobile: 640,
};

export const FALLBACK_GROUP_ID = "weitere";

export type Group = { id: string; label: string };
export type ScreenRef = { id: string; title?: string; group?: string };
export type MatrixShots = Partial<Record<Viewport, string>>;

export type LocaleText = {
  title: string;
  bodyMd: string;
  dir: string;
  gruppe?: string;
  start?: string;
  prozesse: string[];
  questions: string[];
  screens: string[];
  missingImages: string[];
  uiIgnore: string[];
  staleTerms: string[];
};

export type Step = {
  id: string;
  slug: string;
  label: string;
  shots: Map<string, MatrixShots>;
};

export type Chapter = {
  id: string;
  screenTitle?: string;
  groupId: string;
  texts: Map<string, LocaleText>;
  matrix: Map<string, MatrixShots>;
  steps?: Step[];
  inScreenList: boolean;
  isProcess?: boolean;
};

export type FlowChapter = {
  ref: ScreenRef;
  steps?: Step[];
  shots?: Map<string, MatrixShots>;
};

export type Model = {
  locales: string[];
  defaultLocale: string;
  groups: Array<Group & { chapters: Chapter[] }>;
  planned: Array<{ chapter: Chapter; groupLabel: string }>;
  stats: {
    chapters: number;
    textMissing: number;
    imageMissing: number;
    staleText: number;
    planned: number;
  };
};

export function hasText(chapter: Chapter): boolean {
  return chapter.texts.size > 0;
}

export function hasMatrix(chapter: Chapter): boolean {
  return chapter.matrix.size > 0 || (chapter.steps?.length ?? 0) > 0;
}

export function isPlanned(chapter: Chapter): boolean {
  return chapter.inScreenList && !hasText(chapter) && !hasMatrix(chapter);
}

export function isTextMissing(chapter: Chapter): boolean {
  return !hasText(chapter) && hasMatrix(chapter);
}

export function missingImagesOf(chapter: Chapter): string[] {
  return [...chapter.texts.values()].flatMap((text) => text.missingImages);
}

export function staleTermsOf(chapter: Chapter): string[] {
  return [...new Set([...chapter.texts.values()].flatMap((text) => text.staleTerms))];
}

export function chapterTitle(chapter: Chapter, locale: string, defaultLocale: string): string {
  return (
    chapter.texts.get(locale)?.title ||
    chapter.texts.get(defaultLocale)?.title ||
    chapter.screenTitle ||
    chapter.id
  );
}

function slugify(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export type ChapterSources = {
  screens: ScreenRef[];
  flowChapters: FlowChapter[];
  textsByLocale: Map<string, Map<string, LocaleText>>;
  matrix: Map<string, Map<string, MatrixShots>>;
  processIds: Set<string>;
  groups: Group[];
  fallbackGroup: Group;
};

/** Position and configured group of every listed screen, flow chapters after screens. */
type ScreenList = Map<string, { rank: number; group?: string }>;

function collectChapters(sources: ChapterSources): Map<string, Chapter> {
  const chapters = new Map<string, Chapter>();
  const ensureChapter = (id: string): Chapter =>
    chapters.getOrInsertComputed(id, () => ({
      id,
      groupId: FALLBACK_GROUP_ID,
      texts: new Map(),
      matrix: new Map(),
      inScreenList: false,
    }));

  for (const screen of [...sources.screens, ...sources.flowChapters.map((entry) => entry.ref)]) {
    const chapter = ensureChapter(screen.id);
    chapter.inScreenList = true;
    chapter.screenTitle = screen.title;
  }
  for (const [locale, texts] of sources.textsByLocale) {
    for (const [id, text] of texts) ensureChapter(id).texts.set(locale, text);
  }
  for (const [id, perLocale] of sources.matrix) ensureChapter(id).matrix = perLocale;
  for (const entry of sources.flowChapters) {
    const chapter = ensureChapter(entry.ref.id);
    if (entry.shots) chapter.matrix = entry.shots;
    if (entry.steps) chapter.steps = entry.steps;
  }
  for (const id of sources.processIds) {
    const chapter = chapters.get(id);
    if (chapter) chapter.isProcess = true;
  }
  return chapters;
}

/** Sets every chapter's groupId and returns the groups, the fallback group last. */
function assignGroups(
  defaultLocale: string,
  chapters: Iterable<Chapter>,
  sources: ChapterSources,
  listed: ScreenList,
): Group[] {
  const groups = [...sources.groups];
  const findGroup = (key: string): Group | undefined =>
    groups.find((group) => group.id === key || group.label.toLowerCase() === key.toLowerCase());
  const createGroup = (label: string): Group => {
    const group = { id: slugify(label) || "gruppe", label };
    groups.push(group);
    return group;
  };
  // A text's frontmatter wins over the screen list; only its unknown groups are created.
  const wantedGroup = (chapter: Chapter): Group | undefined => {
    const primary = chapter.texts.get(defaultLocale) ?? [...chapter.texts.values()][0];
    if (primary?.gruppe) return findGroup(primary.gruppe) ?? createGroup(primary.gruppe);
    const configKey = listed.get(chapter.id)?.group;
    return configKey ? findGroup(configKey) : undefined;
  };

  let usedFallback: Group | undefined;
  for (const chapter of chapters) {
    let group = wantedGroup(chapter);
    if (!group) {
      usedFallback = findGroup(FALLBACK_GROUP_ID) ?? sources.fallbackGroup;
      group = usedFallback;
    }
    chapter.groupId = group.id;
  }
  if (usedFallback && !groups.includes(usedFallback)) groups.push(usedFallback);
  const isFallback = (group: Group): number => Number(group.id === FALLBACK_GROUP_ID);
  return groups.sort((a, b) => isFallback(a) - isFallback(b));
}

export function assembleModel(config: HandbuchConfig, sources: ChapterSources): Model {
  const chapters = collectChapters(sources);
  const listed: ScreenList = new Map(
    [...sources.screens, ...sources.flowChapters.map((entry) => entry.ref)].map((screen, rank) => [
      screen.id,
      { rank, group: screen.group },
    ]),
  );
  const groups = assignGroups(config.defaultLocale, chapters.values(), sources, listed);

  const collator = new Intl.Collator("de", { sensitivity: "base" });
  const titleOf = (chapter: Chapter) =>
    chapterTitle(chapter, config.defaultLocale, config.defaultLocale);
  const rankOf = (chapter: Chapter): number =>
    listed.get(chapter.id)?.rank ?? Number.MAX_SAFE_INTEGER;
  const compare = (a: Chapter, b: Chapter): number => {
    const bySource = config.sort === "title" ? 0 : rankOf(a) - rankOf(b);
    return bySource || collator.compare(titleOf(a), titleOf(b));
  };

  const all = [...chapters.values()].sort(compare);
  const planned = all.filter(isPlanned);
  const documented = all.filter((chapter) => !isPlanned(chapter));
  const groupLabel = (id: string) => groups.find((group) => group.id === id)?.label ?? id;

  return {
    locales: config.locales,
    defaultLocale: config.defaultLocale,
    groups: groups
      .map((group) => ({
        ...group,
        chapters: documented.filter((c) => c.groupId === group.id),
      }))
      .filter((group) => group.chapters.length > 0),
    planned: planned.map((chapter) => ({
      chapter,
      groupLabel: groupLabel(chapter.groupId),
    })),
    stats: {
      chapters: documented.length,
      textMissing: documented.filter(isTextMissing).length,
      imageMissing: documented.filter((chapter) => missingImagesOf(chapter).length > 0).length,
      staleText: documented.filter((chapter) => staleTermsOf(chapter).length > 0).length,
      planned: planned.length,
    },
  };
}
