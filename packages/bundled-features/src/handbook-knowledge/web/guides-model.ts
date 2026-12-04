import type { NavNode } from "@cosmicdrift/kumiko-renderer/headless";

export type GuideEntry = {
  readonly id: string;
  readonly kind: "process" | "screen";
  readonly title: string;
  readonly questions: readonly string[];
  readonly screens: readonly string[];
  readonly start?: string;
};

export type GuideArea = {
  readonly key: string;
  readonly label: string;
  readonly icon?: string;
  readonly guides: readonly GuideEntry[];
};

export const OTHER_AREA_KEY = "other";

const SCREEN_SEGMENT = ":screen:";
const MIN_PREFIX_LENGTH = 4;
const MIN_SEARCH_WORD_LENGTH = 3;
const COMMON_WORD_SHARE = 0.2;

export function localScreenId(screenId: string): string {
  const at = screenId.indexOf(SCREEN_SEGMENT);
  return at < 0 ? screenId : screenId.slice(at + SCREEN_SEGMENT.length);
}

export function isProcess(entry: GuideEntry): boolean {
  return entry.kind === "process";
}

function wordsOf(text: string): readonly string[] {
  return text.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");
}

// A word matches when it occurs in the text, or when it is an inflected form of a text word
// of at least four letters ("Mietern" finds "Mieter").
function wordMatches(word: string, text: string, textWords: readonly string[]): boolean {
  if (text.includes(word)) return true;
  return (
    word.length >= MIN_PREFIX_LENGTH &&
    textWords.some((textWord) => textWord.length >= MIN_PREFIX_LENGTH && word.startsWith(textWord))
  );
}

function significantWords(words: readonly string[]): readonly string[] {
  const longEnough = words.filter((word) => word.length >= MIN_SEARCH_WORD_LENGTH);
  return longEnough.length > 0 ? longEnough : words;
}

function searchTextOf(entry: GuideEntry): { text: string; words: readonly string[] } {
  const text = [entry.title, ...entry.questions].join(" ").toLowerCase();
  return { text, words: wordsOf(text) };
}

// A word found on more than a fifth of the pages ("Mieter" in a tenancy app) says little; it only
// counts when no other word of the query hits anything.
export function searchGuides(entries: readonly GuideEntry[], query: string): readonly GuideEntry[] {
  const allWords = wordsOf(query.toLowerCase());
  if (allWords.length === 0) return entries;
  const searchWords = significantWords(allWords);
  const texts = entries.map(searchTextOf);
  const matches = entries.map((_entry, index) =>
    searchWords.map((word) =>
      wordMatches(word, texts[index]?.text ?? "", texts[index]?.words ?? []),
    ),
  );
  const isCommon = searchWords.map(
    (_word, wordIndex) =>
      matches.filter((row) => row[wordIndex] === true).length > entries.length * COMMON_WORD_SHARE,
  );
  const rareHit = matches.some((row) => row.some((hit, wordIndex) => hit && !isCommon[wordIndex]));
  const scoreOf = (row: readonly boolean[]): number =>
    row.filter((hit, wordIndex) => hit && (!rareHit || !isCommon[wordIndex])).length;
  return entries
    .map((entry, index) => ({ entry, score: scoreOf(matches[index] ?? []) }))
    .filter((scored) => scored.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title))
    .map((scored) => scored.entry);
}

export type ScreenFeatureContext = {
  readonly feature: string;
  readonly featureOfScreen: (localScreenId: string) => string | undefined;
};

// A guide that lists the screen earlier in its `screens` really starts there, so it goes first.
// On equal positions the guide with more screens of the same feature goes first: most of it plays
// out in this feature. Remaining ties keep the catalog order.
export function guidesForScreen(
  entries: readonly GuideEntry[],
  screenId: string,
  featureContext?: ScreenFeatureContext,
): readonly GuideEntry[] {
  const sameFeatureScreens = (entry: GuideEntry): number =>
    featureContext === undefined
      ? 0
      : entry.screens.filter(
          (screen) => featureContext.featureOfScreen(screen) === featureContext.feature,
        ).length;
  return entries
    .filter((entry) => entry.screens.includes(screenId))
    .map((entry, order) => ({
      entry,
      order,
      position: entry.screens.indexOf(screenId),
      featureScreens: sameFeatureScreens(entry),
    }))
    .sort(
      (a, b) => a.position - b.position || b.featureScreens - a.featureScreens || a.order - b.order,
    )
    .map((sorted) => sorted.entry);
}

function qualifiedScreensUnder(node: NavNode): readonly string[] {
  return [
    ...(node.screen !== undefined ? [node.screen] : []),
    ...node.children.flatMap(qualifiedScreensUnder),
  ];
}

export function featureOfQualifiedScreen(qualifiedScreenId: string): string | undefined {
  const at = qualifiedScreenId.indexOf(SCREEN_SEGMENT);
  return at < 0 ? undefined : qualifiedScreenId.slice(0, at);
}

type AreaCandidate = {
  readonly node: NavNode;
  readonly screenIds: readonly string[];
  readonly navsPerFeature: ReadonlyMap<string, number>;
};

function countByFeature(qualifiedScreens: readonly string[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const qualified of qualifiedScreens) {
    const feature = featureOfQualifiedScreen(qualified);
    if (feature !== undefined) counts.set(feature, (counts.get(feature) ?? 0) + 1);
  }
  return counts;
}

function areaOfGuide(
  guide: GuideEntry,
  areas: readonly AreaCandidate[],
  featureOfScreen: (localScreenId: string) => string | undefined,
): AreaCandidate | undefined {
  for (const screen of guide.screens) {
    const direct = areas.find((area) => area.screenIds.includes(screen));
    if (direct !== undefined) return direct;
  }
  for (const screen of guide.screens) {
    const feature = featureOfScreen(screen);
    if (feature === undefined) continue;
    let best: AreaCandidate | undefined;
    let bestCount = 0;
    for (const area of areas) {
      const count = area.navsPerFeature.get(feature) ?? 0;
      if (count > bestCount) {
        best = area;
        bestCount = count;
      }
    }
    if (best !== undefined) return best;
  }
  return undefined;
}

// A guide goes to the first nav group that holds one of its screens. Detail and edit screens have
// no nav of their own, so those fall back to the group with the most navs of the screen's feature.
// Groups with the same label are one area.
export function groupGuidesByArea(
  guides: readonly GuideEntry[],
  navTree: readonly NavNode[],
  excludedScreenId: string,
  featureOfScreen: (localScreenId: string) => string | undefined = () => undefined,
  translateLabel: (label: string) => string = (label) => label,
): readonly GuideArea[] {
  const areas: AreaCandidate[] = navTree
    .map((node) => {
      const qualified = qualifiedScreensUnder(node);
      return {
        node,
        screenIds: qualified.map(localScreenId),
        navsPerFeature: countByFeature(qualified),
      };
    })
    .filter(({ screenIds }) => !screenIds.includes(excludedScreenId));
  const placed = new Map<NavNode, GuideEntry[]>();
  const others: GuideEntry[] = [];
  for (const guide of guides) {
    const area = areaOfGuide(guide, areas, featureOfScreen);
    if (area === undefined) others.push(guide);
    else placed.set(area.node, [...(placed.get(area.node) ?? []), guide]);
  }
  const merged = new Map<string, { area: GuideArea; guides: GuideEntry[] }>();
  for (const { node } of areas) {
    const inArea = placed.get(node);
    if (inArea === undefined) continue;
    const labelText = translateLabel(node.label);
    const existing = merged.get(labelText);
    if (existing !== undefined) existing.guides.push(...inArea);
    else
      merged.set(labelText, {
        area: {
          key: node.qualifiedName,
          label: node.label,
          ...(node.icon !== undefined && { icon: node.icon }),
          guides: [],
        },
        guides: [...inArea],
      });
  }
  const result: GuideArea[] = [...merged.values()].map(({ area, guides: inArea }) => ({
    ...area,
    guides: inArea,
  }));
  return others.length > 0
    ? [...result, { key: OTHER_AREA_KEY, label: "", guides: others }]
    : result;
}

export type HeadingItem = { readonly id: string; readonly title: string };

function slugOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

const HEADING_PATTERN = /<h([23])>(.*?)<\/h\1>/g;

// Marked emits headings without ids; the page-html is already escaped, so the heading text can
// be reused as an id source and as a plain-text title after stripping inline tags.
export function withHeadingIds(html: string): { html: string; headings: readonly HeadingItem[] } {
  const headings: HeadingItem[] = [];
  const taken = new Set<string>();
  const withIds = html.replace(HEADING_PATTERN, (_whole, level: string, inner: string) => {
    const title = decodeBasicEntities(inner.replace(/<[^>]*>/g, ""));
    const base = slugOf(title) || "section";
    let id = base;
    for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
    taken.add(id);
    if (level === "2") headings.push({ id, title });
    return `<h${level} id="${id}">${inner}</h${level}>`;
  });
  return { html: withIds, headings };
}

function decodeBasicEntities(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

export function findScreenQualifiedName(
  features: readonly {
    readonly featureName: string;
    readonly screens: readonly { readonly id: string }[];
  }[],
  screenId: string,
): string | undefined {
  for (const feature of features) {
    if (feature.screens.some((screen) => localScreenId(screen.id) === screenId)) {
      return `${feature.featureName}${SCREEN_SEGMENT}${screenId}`;
    }
  }
  return undefined;
}

export type GuideCatalog = {
  readonly pages: readonly GuideEntry[];
  readonly exampleSearches: readonly string[];
  readonly reportScreen?: string;
};

export type GuidePageHtml = GuideEntry & { readonly bodyHtml: string };
