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
const TITLE_HIT_WEIGHT = 2;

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

function scoreGuide(entry: GuideEntry, searchWords: readonly string[]): number {
  const title = entry.title.toLowerCase();
  const titleWords = wordsOf(title);
  const questions = entry.questions.map((question) => question.toLowerCase());
  let score = 0;
  for (const word of searchWords) {
    const inTitle = wordMatches(word, title, titleWords);
    const questionHits = questions.filter((question) =>
      wordMatches(word, question, wordsOf(question)),
    ).length;
    if (!inTitle && questionHits === 0) return 0;
    score += (inTitle ? TITLE_HIT_WEIGHT : 0) + questionHits;
  }
  return score;
}

export function searchGuides(entries: readonly GuideEntry[], query: string): readonly GuideEntry[] {
  const searchWords = wordsOf(query.toLowerCase());
  if (searchWords.length === 0) return entries;
  return entries
    .map((entry, position) => ({ entry, position, score: scoreGuide(entry, searchWords) }))
    .filter((scored) => scored.score > 0)
    .sort((a, b) => b.score - a.score || a.position - b.position)
    .map((scored) => scored.entry);
}

export function guidesForScreen(
  entries: readonly GuideEntry[],
  screenId: string,
): readonly GuideEntry[] {
  return entries.filter((entry) => entry.screens.includes(screenId));
}

function screensUnder(node: NavNode): readonly string[] {
  return [
    ...(node.screen !== undefined ? [localScreenId(node.screen)] : []),
    ...node.children.flatMap(screensUnder),
  ];
}

export function groupGuidesByArea(
  guides: readonly GuideEntry[],
  navTree: readonly NavNode[],
  excludedScreenId: string,
): readonly GuideArea[] {
  const areas = navTree
    .map((node) => ({ node, screenIds: screensUnder(node) }))
    .filter(({ screenIds }) => !screenIds.includes(excludedScreenId));
  const placed = new Map<string, GuideEntry[]>();
  const others: GuideEntry[] = [];
  for (const guide of guides) {
    const first = guide.screens[0];
    const area = first === undefined ? undefined : areas.find((a) => a.screenIds.includes(first));
    if (area === undefined) others.push(guide);
    else
      placed.set(area.node.qualifiedName, [...(placed.get(area.node.qualifiedName) ?? []), guide]);
  }
  const result: GuideArea[] = areas.flatMap(({ node }) => {
    const inArea = placed.get(node.qualifiedName);
    return inArea === undefined
      ? []
      : [
          {
            key: node.qualifiedName,
            label: node.label,
            ...(node.icon !== undefined && { icon: node.icon }),
            guides: inArea,
          },
        ];
  });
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
