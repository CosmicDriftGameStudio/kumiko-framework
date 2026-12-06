import { type RefCallback, useCallback, useMemo, useState } from "react";
import {
  type EntryLabelMeasure,
  type EntryLabelWidths,
  entryDisplayKind,
  type TimelineEntry,
} from "../../app/timeline-entries.ts";

// Text sizes of the entry marks (text-xs title on a bar, text-[11px] beside it), in px.
const BAR_TITLE_FONT = "500 12px";
const LABEL_TITLE_FONT = "500 11px";
const LABEL_SUBTITLE_FONT = "400 11px";
// As rendered: px-2 plus border of a bar; px-0.5, dot and gap-1.5 of a flag; the gap-1.5 before an outside label.
const BAR_CHROME_PX = 18;
const FLAG_CHROME_PX = 18;
const OUTSIDE_GAP_PX = 6;
const TITLE_SUBTITLE_GAP_PX = 4;
// Canvas metrics can run a few pixels short of the rendered web font; a label cut by that would lose its last characters.
const MEASURE_SLACK_PX = 8;
// A flag without subtitle shows its day as dd.mm.
const FLAG_DATE_SAMPLE = "00.00.";

type TextWidth = (font: string, text: string) => number;

function canvasTextWidth(family: string): TextWidth | undefined {
  if (typeof document === "undefined") return undefined;
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = document.createElement("canvas").getContext("2d");
  } catch {
    return undefined;
  }
  if (context === null) return undefined;
  const canvas = context;
  return (font, text) => {
    canvas.font = `${font} ${family}`;
    return canvas.measureText(text).width;
  };
}

/** Track width in px and the track's font family, plus a ref to attach to it; width is 0 until the browser has laid it out. */
export function useTrackSize(): {
  readonly ref: RefCallback<HTMLElement>;
  readonly width: number;
  readonly fontFamily: string;
} {
  const [width, setWidth] = useState(0);
  const [fontFamily, setFontFamily] = useState("sans-serif");
  const ref = useCallback((node: HTMLElement | null) => {
    if (node === null || typeof ResizeObserver === "undefined") return;
    setFontFamily(getComputedStyle(node).fontFamily || "sans-serif");
    const observer = new ResizeObserver((observed) => {
      const next = observed[0]?.contentRect.width;
      if (next !== undefined) setWidth(next);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, width, fontFamily };
}

/** Label widths measured with the page's own font; undefined while the track has no width or there is no canvas. */
export function useEntryLabelMeasure(
  fontFamily: string,
  trackWidthPx: number,
): EntryLabelMeasure | undefined {
  return useMemo(() => {
    if (trackWidthPx <= 0) return undefined;
    const width = canvasTextWidth(fontFamily);
    if (width === undefined) return undefined;
    const toPercent = (px: number): number => (px / trackWidthPx) * 100;
    const cache = new WeakMap<TimelineEntry, EntryLabelWidths>();
    return (entry: TimelineEntry) => {
      const cached = cache.get(entry);
      if (cached !== undefined) return cached;
      const flag = entryDisplayKind(entry) === "flag";
      const titleOnBar = width(BAR_TITLE_FONT, entry.title);
      const title = width(LABEL_TITLE_FONT, entry.title);
      const barSubtitle =
        entry.subtitle === undefined ? 0 : width(LABEL_SUBTITLE_FONT, entry.subtitle);
      const subtitleText = entry.subtitle ?? (flag ? FLAG_DATE_SAMPLE : undefined);
      const subtitle =
        subtitleText === undefined
          ? 0
          : width(LABEL_SUBTITLE_FONT, subtitleText) + TITLE_SUBTITLE_GAP_PX;
      const widths: EntryLabelWidths = {
        titlePercent: toPercent(
          Math.max(titleOnBar, barSubtitle) + BAR_CHROME_PX + MEASURE_SLACK_PX,
        ),
        labelPercent: toPercent(
          title + subtitle + (flag ? FLAG_CHROME_PX : OUTSIDE_GAP_PX) + MEASURE_SLACK_PX,
        ),
      };
      cache.set(entry, widths);
      return widths;
    };
  }, [fontFamily, trackWidthPx]);
}
