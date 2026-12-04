import { SELECT_OPTION_TONES, type SelectOptionTone } from "@cosmicdrift/kumiko-types/fields";
import { TIMELINE_ENTRY_KINDS, type TimelineEntryKind } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { DAY_MS, overlapsWindow, type TimelineWindow } from "./timeline-range.ts";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const FLAG_SPAN_SHARE = 0.1;
const MIN_BAR_SPAN_SHARE = 0.02;

export type TimelineEntry = {
  readonly id: string;
  readonly startMs: number;
  /** Exclusive instant; a date-only `end` counts through the end of that day. Undefined: a point in time. */
  readonly endMs: number | undefined;
  readonly title: string;
  readonly subtitle: string | undefined;
  readonly kind: TimelineEntryKind;
  readonly tone: SelectOptionTone | undefined;
  readonly screen: string | undefined;
};

// Offset-less date-times are rejected: Date.parse would read them in the browser's time zone.
const instantText = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

const entryRowSchema = z
  .object({
    id: z.string().min(1),
    start: instantText,
    end: instantText.optional(),
    title: z.string(),
    subtitle: z.string().optional(),
    kind: z.enum(TIMELINE_ENTRY_KINDS),
    tone: z.enum(SELECT_OPTION_TONES).optional(),
    screen: z.string().min(1).optional(),
  })
  .transform(
    (row): TimelineEntry => ({
      id: row.id,
      startMs: Date.parse(row.start),
      endMs:
        row.end === undefined
          ? undefined
          : Date.parse(row.end) + (DATE_ONLY_PATTERN.test(row.end) ? DAY_MS : 0),
      title: row.title,
      subtitle: row.subtitle,
      kind: row.kind,
      tone: row.tone,
      screen: row.screen,
    }),
  )
  .refine((entry) => entry.endMs === undefined || entry.endMs > entry.startMs);

const laneAnswerSchema = z.object({ rows: z.array(entryRowSchema) });

/** Single place where a lane answer is trusted; `undefined` means the query broke its contract. */
export function parseLaneAnswer(answer: unknown): readonly TimelineEntry[] | undefined {
  const parsed = laneAnswerSchema.safeParse(answer);
  return parsed.success ? parsed.data.rows : undefined;
}

/** An entry without `end` is a flag whatever its `kind` says. */
export function entryDisplayKind(entry: TimelineEntry): TimelineEntryKind {
  return entry.endMs === undefined ? "flag" : entry.kind;
}

type Span = { readonly startMs: number; readonly endMs: number };

/** Entries that run at the same time land in separate rows; each goes into the first row that is free at its start. */
export function stackLaneRows<T extends Span>(items: readonly T[]): T[][] {
  const sorted = [...items].sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs);
  const rows: T[][] = [];
  const rowEnds: number[] = [];
  for (const item of sorted) {
    const free = rowEnds.findIndex((rowEnd) => rowEnd <= item.startMs);
    const index = free === -1 ? rows.length : free;
    if (free === -1) rows.push([]);
    rows[index]?.push(item);
    rowEnds[index] = item.endMs;
  }
  return rows;
}

// Flags and thin bars claim room for their label/hit area, not just their time span.
function occupiedEndMs(entry: TimelineEntry, range: TimelineWindow): number {
  const windowSpan = range.endMs - range.startMs;
  if (entryDisplayKind(entry) === "flag") return entry.startMs + windowSpan * FLAG_SPAN_SHARE;
  return Math.max(entry.endMs ?? entry.startMs, entry.startMs + windowSpan * MIN_BAR_SPAN_SHARE);
}

export type OccupiedEntry = {
  readonly entry: TimelineEntry;
  readonly startMs: number;
  readonly endMs: number;
};

/** The lane's entries inside the window, stacked into rows. */
export function layoutLane(
  entries: readonly TimelineEntry[],
  range: TimelineWindow,
): OccupiedEntry[][] {
  const visible = entries
    .map(
      (entry): OccupiedEntry => ({
        entry,
        startMs: entry.startMs,
        endMs: occupiedEndMs(entry, range),
      }),
    )
    .filter((item) => overlapsWindow(range, item.startMs, item.entry.endMs ?? item.startMs + 1));
  return stackLaneRows(visible);
}
