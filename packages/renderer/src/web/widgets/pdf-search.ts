export type PdfMatch = {
  readonly page: number;
  /** Position of the match among all matches on its page, in text-layer order. */
  readonly ordinalOnPage: number;
};

export type PdfMatchInfo = {
  readonly count: number;
  /** 0-based index of the active match. */
  readonly index: number;
};

export const HIT_CLASS = "pdf-hit";
export const ACTIVE_HIT_CLASS = "pdf-hit-active";
export const HIT_BAND_CLASS = "pdf-hit-band";
export const ACTIVE_HIT_BAND_CLASS = "pdf-hit-band-active";

export type HitRect = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

/**
 * One rect per visual line: rects whose vertical extents overlap fuse from the leftmost left to the
 * rightmost right, so a passage over table cells reads as one band instead of one chip per text span.
 */
export function mergeLineRects(rects: readonly HitRect[]): readonly HitRect[] {
  const lines: HitRect[] = [];
  for (const rect of [...rects].sort((a, b) => a.top - b.top || a.left - b.left)) {
    const index = lines.findIndex((line) => rect.top < line.bottom && rect.bottom > line.top);
    const line = lines[index];
    if (line === undefined) {
      lines.push(rect);
    } else {
      lines[index] = {
        left: Math.min(line.left, rect.left),
        top: Math.min(line.top, rect.top),
        right: Math.max(line.right, rect.right),
        bottom: Math.max(line.bottom, rect.bottom),
      };
    }
  }
  return lines;
}

/** The part of one match that lies inside one text item (a text-layer span). */
export type MatchSegment = { readonly item: number; readonly start: number; readonly end: number };

const WHITESPACE = /\s/;

type CharOrigin = { readonly item: number; readonly offset: number };

/** The items as one lowercase string without whitespace; `origins` maps each of its characters back. */
function searchableText(items: readonly string[]) {
  let haystack = "";
  const origins: CharOrigin[] = [];
  items.forEach((text, item) => {
    for (let offset = 0; offset < text.length; offset++) {
      const char = text.charAt(offset);
      if (WHITESPACE.test(char)) continue;
      for (const lowered of char.toLowerCase()) {
        haystack += lowered;
        origins.push({ item, offset });
      }
    }
  });
  return { haystack, origins };
}

function segmentsOf(origins: readonly CharOrigin[]): MatchSegment[] {
  const segments: MatchSegment[] = [];
  for (const { item, offset } of origins) {
    const last = segments.at(-1);
    if (last?.item === item) segments[segments.length - 1] = { ...last, end: offset + 1 };
    else segments.push({ item, start: offset, end: offset + 1 });
  }
  return segments;
}

/**
 * Case-insensitive, non-overlapping occurrences of `term` across the concatenated items, so a
 * phrase wrapping over several text-layer lines still matches. Whitespace is ignored on both
 * sides because item boundaries and line breaks carry no reliable spaces.
 */
export function findTextMatches(
  items: readonly string[],
  term: string,
): readonly (readonly MatchSegment[])[] {
  const needle = Array.from(term.toLowerCase())
    .filter((char) => !WHITESPACE.test(char))
    .join("");
  if (needle === "") return [];
  const { haystack, origins } = searchableText(items);
  const matches: MatchSegment[][] = [];
  for (
    let from = haystack.indexOf(needle);
    from >= 0;
    from = haystack.indexOf(needle, from + needle.length)
  ) {
    matches.push(segmentsOf(origins.slice(from, from + needle.length)));
  }
  return matches;
}

export function findMatches(
  pageItems: readonly (readonly string[])[],
  term: string,
): readonly PdfMatch[] {
  return pageItems.flatMap((items, pageIndex) =>
    findTextMatches(items, term).map((_, ordinalOnPage) => ({
      page: pageIndex + 1,
      ordinalOnPage,
    })),
  );
}

export function clampPage(page: number, pageCount: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(1, Math.round(page)), Math.max(1, pageCount));
}

/** Page with the largest visible share; ties go to the lower page. */
export function mostVisiblePage(ratios: ReadonlyMap<number, number>): number | null {
  const [best] = [...ratios]
    .filter(([, ratio]) => ratio > 0)
    .sort(([pageA, ratioA], [pageB, ratioB]) => ratioB - ratioA || pageA - pageB);
  return best?.[0] ?? null;
}

type SpanSegment = {
  readonly start: number;
  readonly end: number;
  readonly active: boolean;
  readonly ordinal: number;
};

/** Text spans only; pdf.js nests them inside marked-content spans of tagged PDFs. */
function textLeafSpans(container: HTMLElement): HTMLSpanElement[] {
  return [...container.querySelectorAll("span")].filter(
    (span) => span.querySelector("span") === null,
  );
}

function renderMarkedText(span: HTMLSpanElement, segments: readonly SpanSegment[]): void {
  const text = span.textContent ?? "";
  const nodes: (Text | HTMLElement)[] = [];
  let cursor = 0;
  for (const { start, end, active, ordinal } of segments) {
    if (start > cursor) nodes.push(span.ownerDocument.createTextNode(text.slice(cursor, start)));
    const mark = span.ownerDocument.createElement("mark");
    mark.className = active ? `${HIT_CLASS} ${ACTIVE_HIT_CLASS}` : HIT_CLASS;
    mark.setAttribute("data-hit-ordinal", String(ordinal));
    mark.textContent = text.slice(start, end);
    nodes.push(mark);
    cursor = end;
  }
  if (cursor < text.length) nodes.push(span.ownerDocument.createTextNode(text.slice(cursor)));
  span.replaceChildren(...nodes);
}

function hitRectsByOrdinal(container: HTMLElement) {
  const hits = new Map<string, { active: boolean; rects: HitRect[] }>();
  for (const mark of container.querySelectorAll<HTMLElement>("mark")) {
    const ordinal = mark.getAttribute("data-hit-ordinal") ?? "";
    const hit = hits.get(ordinal) ?? { active: false, rects: [] };
    hit.active ||= mark.classList.contains(ACTIVE_HIT_CLASS);
    hit.rects.push(...[...mark.getClientRects()].filter((rect) => rect.width > 0));
    hits.set(ordinal, hit);
  }
  return [...hits.values()];
}

function hitBand(doc: Document, line: HitRect, layer: DOMRect, active: boolean): HTMLElement {
  const band = doc.createElement("div");
  band.className = active ? `${HIT_BAND_CLASS} ${ACTIVE_HIT_BAND_CLASS}` : HIT_BAND_CLASS;
  band.style.cssText = [
    "position:absolute",
    "pointer-events:none",
    `left:${(100 * (line.left - layer.left)) / layer.width}%`,
    `top:${(100 * (line.top - layer.top)) / layer.height}%`,
    `width:${(100 * (line.right - line.left)) / layer.width}%`,
    `height:${(100 * (line.bottom - line.top)) / layer.height}%`,
  ].join(";");
  return band;
}

function removeHitBands(container: HTMLElement): void {
  for (const band of container.querySelectorAll(`.${HIT_BAND_CLASS}`)) band.remove();
}

/**
 * Bands are positioned in percent of the layer so they follow the sheet's fit-to-width transform
 * without re-measuring; a layer without layout (zero size) gets none.
 */
function renderHitBands(container: HTMLElement): void {
  removeHitBands(container);
  const layer = container.getBoundingClientRect();
  // skip: a layer without layout yet has nothing to place the bands on
  if (layer.width === 0 || layer.height === 0) return;
  const bands = hitRectsByOrdinal(container).flatMap(({ active, rects }) =>
    mergeLineRects(rects).map((line) => hitBand(container.ownerDocument, line, layer, active)),
  );
  container.prepend(...bands);
}

function segmentsBySpanOf(
  matches: ReturnType<typeof findTextMatches>,
  activeOrdinal: number | null,
): ReadonlyMap<number, readonly SpanSegment[]> {
  const bySpan = new Map<number, SpanSegment[]>();
  matches.forEach((segments, ordinal) => {
    for (const { item, start, end } of segments) {
      const forSpan = bySpan.get(item) ?? [];
      forSpan.push({ start, end, active: ordinal === activeOrdinal, ordinal });
      bySpan.set(item, forSpan);
    }
  });
  return bySpan;
}

/** Wraps exactly the matched characters in <mark>; the active match also gets the stronger class. */
export function markTextLayer(
  container: HTMLElement,
  term: string,
  activeOrdinal: number | null,
): void {
  removeHitBands(container);
  const spans = textLeafSpans(container);
  for (const span of spans) {
    if (span.querySelector("mark") !== null) span.replaceChildren(span.textContent ?? "");
  }
  const matches = findTextMatches(
    spans.map((span) => span.textContent ?? ""),
    term,
  );
  for (const [item, segments] of segmentsBySpanOf(matches, activeOrdinal)) {
    const span = spans[item];
    if (span !== undefined) renderMarkedText(span, segments);
  }
  renderHitBands(container);
}
