import { SELECT_OPTION_TONES, type SelectOptionTone } from "@cosmicdrift/kumiko-types/fields";
import {
  TIMELINE_ENTRY_KINDS,
  type TimelineEntryKind,
  type TimelineLane,
  type TimelineView,
} from "@cosmicdrift/kumiko-types/screen";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { rendererWarn } from "../dev-console.ts";
import { DAY_MS, overlapsWindow, placeInWindow, type TimelineWindow } from "./timeline-range.ts";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const FLAG_SPAN_SHARE = 0.1;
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
  /** Screen opened on click; its id is `entityId`. Loses against `clientAction` when both are set. */
  readonly screen: string | undefined;
  /** Target id for `screen`; the row `id` when absent (the row id may be composite to stay unique in the lane). */
  readonly entityId: string | undefined;
  /** Search parameters of the `screen` target. */
  readonly params: Readonly<Record<string, string>> | undefined;
  /** Registered client action run on click, without a success toast. Wins over `screen`. */
  readonly clientAction: TimelineEntryClientAction | undefined;
};

export type TimelineEntryClientAction = {
  readonly action: string;
  readonly payload?: Readonly<Record<string, unknown>> | undefined;
};

export function entryHasTarget(entry: TimelineEntry): boolean {
  return entry.clientAction !== undefined || entry.screen !== undefined;
}

// Offset-less date-times are rejected: Date.parse would read them in the browser's time zone.
const instantText = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

// The axis is made of UTC midnights, so an instant lands on the calendar day and time of day it has
// in the user's zone; Date.parse would put 00:30+01:00 on the previous axis day.
function axisInstantMs(text: string, timeZone: string): number {
  if (DATE_ONLY_PATTERN.test(text)) return Date.parse(text);
  return Temporal.Instant.from(text)
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toZonedDateTime("UTC").epochMilliseconds;
}

function entryRowSchema(timeZone: string) {
  return z
    .object({
      id: z.string().min(1),
      start: instantText,
      end: instantText.optional(),
      title: z.string(),
      subtitle: z.string().optional(),
      kind: z.enum(TIMELINE_ENTRY_KINDS),
      tone: z.enum(SELECT_OPTION_TONES).optional(),
      screen: z.string().min(1).optional(),
      entityId: z.string().min(1).optional(),
      params: z.record(z.string(), z.string()).optional(),
      clientAction: z
        .object({
          action: z.string().min(1),
          payload: z.record(z.string(), z.unknown()).optional(),
        })
        .optional(),
    })
    .transform(
      (row): TimelineEntry => ({
        id: row.id,
        startMs: axisInstantMs(row.start, timeZone),
        endMs:
          row.end === undefined
            ? undefined
            : axisInstantMs(row.end, timeZone) + (DATE_ONLY_PATTERN.test(row.end) ? DAY_MS : 0),
        title: row.title,
        subtitle: row.subtitle,
        kind: row.kind,
        tone: row.tone,
        screen: row.screen,
        entityId: row.entityId,
        params: row.params,
        clientAction: row.clientAction,
      }),
    )
    .refine((entry) => entry.endMs === undefined || entry.endMs >= entry.startMs)
    .transform(
      (entry): TimelineEntry =>
        entry.endMs === entry.startMs ? { ...entry, endMs: undefined } : entry,
    );
}

const laneEnvelopeSchema = z.object({ rows: z.array(z.unknown()) });

export type LaneAnswer = {
  readonly entries: readonly TimelineEntry[];
  /** Rows that broke the row contract and were left out. */
  readonly rejectedRowCount: number;
};

/** Single place where a lane answer is trusted; `undefined` means the query broke its envelope contract. Rows are checked one by one so one bad row does not hide the others. */
export function parseLaneAnswer(answer: unknown, timeZone: string): LaneAnswer | undefined {
  const envelope = laneEnvelopeSchema.safeParse(answer);
  if (!envelope.success) return undefined;
  const rowSchema = entryRowSchema(timeZone);
  const entries: TimelineEntry[] = [];
  let rejectedRowCount = 0;
  envelope.data.rows.forEach((row, index) => {
    const parsed = rowSchema.safeParse(row);
    if (parsed.success) {
      entries.push(parsed.data);
      return;
    }
    rejectedRowCount += 1;
    rendererWarn(`[kumiko] timeline lane row ${index} dropped`, parsed.error.issues);
  });
  return { entries, rejectedRowCount };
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

/** Where an entry's text goes: on the bar, or beside it (pin style) when the bar is too narrow to carry it. */
export type EntryLabelSide = "inside" | "right" | "left";

/** Measured text widths of an entry as a percentage of the track width. */
export type EntryLabelWidths = {
  /** Room the title needs on a bar, padding included. */
  readonly titlePercent: number;
  /** Room title and subtitle need beside the mark, gap included. */
  readonly labelPercent: number;
};

/** Measures an entry's label against the rendered track; absent while there is no layout (server render, tests). */
export type EntryLabelMeasure = (entry: TimelineEntry) => EntryLabelWidths;

/** Without a measurement a bar narrower than this share of the track (percent) is taken to be too small for its title. */
const FALLBACK_NARROW_BAR_PERCENT = 7;

/** Room an outside label claims: measured, else a fixed share of the range */
export function entryLabelPercent(
  entry: TimelineEntry,
  measure: EntryLabelMeasure | undefined,
): number {
  return measure === undefined ? FLAG_SPAN_SHARE * 100 : measure(entry).labelPercent;
}

/** A label beside its mark flips to the left when it would run past the right edge of the track. */
export function entryLabelSide(
  entry: TimelineEntry,
  range: TimelineWindow,
  measure?: EntryLabelMeasure,
): EntryLabelSide {
  const kind = entryDisplayKind(entry);
  const placement = placeInWindow(range, entry.startMs, entry.endMs ?? entry.startMs);
  const titleFits =
    placement.widthPercent >=
    (measure === undefined ? FALLBACK_NARROW_BAR_PERCENT : measure(entry).titlePercent);
  if (kind !== "flag" && titleFits) return "inside";
  const markEndPercent =
    kind === "flag" ? placement.leftPercent : placement.leftPercent + placement.widthPercent;
  return markEndPercent + entryLabelPercent(entry, measure) <= 100 ? "right" : "left";
}

// Flags and bars with an outside label claim room for the label, thin bars for their hit area.
function occupiedSpan(
  entry: TimelineEntry,
  range: TimelineWindow,
  measure: EntryLabelMeasure | undefined,
): { readonly startMs: number; readonly endMs: number } {
  const windowSpan = range.endMs - range.startMs;
  const labelMs = (windowSpan * entryLabelPercent(entry, measure)) / 100;
  const side = entryLabelSide(entry, range, measure);
  // A measured label beside a thin bar starts right after the drawn bar, so only the bar itself counts.
  const minBarMs = measure !== undefined && side !== "inside" ? 0 : windowSpan * MIN_BAR_SPAN_SHARE;
  const markEndMs =
    entryDisplayKind(entry) === "flag"
      ? entry.startMs + (measure === undefined ? windowSpan * MIN_BAR_SPAN_SHARE : 0)
      : Math.max(entry.endMs ?? entry.startMs, entry.startMs + minBarMs);
  if (side === "inside") return { startMs: entry.startMs, endMs: markEndMs };
  if (side === "left") return { startMs: entry.startMs - labelMs, endMs: markEndMs };
  return { startMs: entry.startMs, endMs: markEndMs + labelMs };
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
  measure?: EntryLabelMeasure,
): OccupiedEntry[][] {
  const visible = entries
    .filter((entry) => overlapsWindow(range, entry.startMs, entry.endMs ?? entry.startMs + 1))
    .map((entry): OccupiedEntry => ({ entry, ...occupiedSpan(entry, range, measure) }));
  return stackLaneRows(visible);
}

/** The lanes that show in `view`; a lane without `views` shows in all. */
export function lanesForView(
  lanes: readonly TimelineLane[],
  view: TimelineView,
): readonly TimelineLane[] {
  return lanes.filter((lane) => lane.views === undefined || lane.views.includes(view));
}
