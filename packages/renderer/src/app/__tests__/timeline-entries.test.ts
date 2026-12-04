import { describe, expect, test } from "bun:test";
import {
  entryDisplayKind,
  layoutLane,
  parseLaneAnswer,
  stackLaneRows,
  type TimelineEntry,
} from "../timeline-entries.ts";
import { DAY_MS, timelineWindow } from "../timeline-range.ts";

const day = (month: number, date: number): number => Date.UTC(2027, month - 1, date);

function span(id: string, startMs: number, endMs: number) {
  return { id, startMs, endMs };
}

function entry(overrides: Partial<TimelineEntry> & Pick<TimelineEntry, "id">): TimelineEntry {
  return {
    startMs: day(2, 1),
    endMs: day(2, 10),
    title: overrides.id,
    subtitle: undefined,
    kind: "bar",
    tone: undefined,
    screen: undefined,
    ...overrides,
  };
}

describe("stackLaneRows", () => {
  test("keeps entries that do not overlap in one row", () => {
    const rows = stackLaneRows([
      span("a", day(1, 1), day(1, 10)),
      span("b", day(1, 10), day(1, 20)),
    ]);
    expect(rows.map((row) => row.map((item) => item.id))).toEqual([["a", "b"]]);
  });

  test("puts an overlapping entry into a second row", () => {
    const rows = stackLaneRows([
      span("a", day(1, 1), day(1, 20)),
      span("b", day(1, 10), day(1, 25)),
    ]);
    expect(rows.map((row) => row.map((item) => item.id))).toEqual([["a"], ["b"]]);
  });

  test("reuses the first row that is free again", () => {
    const rows = stackLaneRows([
      span("a", day(1, 1), day(1, 20)),
      span("b", day(1, 5), day(1, 8)),
      span("c", day(1, 9), day(1, 12)),
    ]);
    expect(rows.map((row) => row.map((item) => item.id))).toEqual([["a"], ["b", "c"]]);
  });

  test("does not depend on the input order", () => {
    const rows = stackLaneRows([
      span("late", day(1, 15), day(1, 20)),
      span("early", day(1, 1), day(1, 16)),
    ]);
    expect(rows.map((row) => row.map((item) => item.id))).toEqual([["early"], ["late"]]);
  });

  test("returns no rows for no entries", () => {
    expect(stackLaneRows([])).toEqual([]);
  });
});

describe("parseLaneAnswer", () => {
  test("a date-only end counts through the end of that day", () => {
    const parsed = parseLaneAnswer({
      rows: [{ id: "a", start: "2027-02-01", end: "2027-02-10", title: "A", kind: "bar" }],
    });
    expect(parsed?.[0]?.startMs).toBe(day(2, 1));
    expect(parsed?.[0]?.endMs).toBe(day(2, 10) + DAY_MS);
  });

  test("rejects an answer that breaks the contract instead of guessing", () => {
    expect(
      parseLaneAnswer({ rows: [{ id: "a", start: "nope", title: "A", kind: "bar" }] }),
    ).toBeUndefined();
    expect(
      parseLaneAnswer({ rows: [{ id: "a", start: "2027-02-01", title: "A", kind: "wide" }] }),
    ).toBeUndefined();
    expect(
      parseLaneAnswer({
        rows: [
          { id: "a", start: "2027-02-10", end: "2027-02-01T00:00:00Z", title: "A", kind: "bar" },
        ],
      }),
    ).toBeUndefined();
    expect(parseLaneAnswer({})).toBeUndefined();
  });

  test("accepts an instant with offset or Z but rejects a date-time without offset", () => {
    const parseStart = (start: string) =>
      parseLaneAnswer({ rows: [{ id: "a", start, title: "A", kind: "flag" }] });

    expect(parseStart("2027-02-01T10:00:00Z")?.[0]?.startMs).toBe(Date.UTC(2027, 1, 1, 10));
    expect(parseStart("2027-02-01T10:00:00+02:00")?.[0]?.startMs).toBe(Date.UTC(2027, 1, 1, 8));
    expect(parseStart("2027-02-01T10:00:00")).toBeUndefined();
  });
});

describe("entryDisplayKind", () => {
  test("an entry without end is a flag whatever its kind says", () => {
    expect(entryDisplayKind(entry({ id: "a", endMs: undefined, kind: "bar" }))).toBe("flag");
    expect(entryDisplayKind(entry({ id: "b", kind: "gap" }))).toBe("gap");
  });
});

describe("layoutLane", () => {
  const quarter = timelineWindow("quarter", day(2, 1));

  test("drops entries outside the window and stacks overlapping ones", () => {
    const rows = layoutLane(
      [
        entry({ id: "outside", startMs: day(8, 1), endMs: day(8, 5) }),
        entry({ id: "a", startMs: day(1, 1), endMs: day(2, 1) }),
        entry({ id: "b", startMs: day(1, 20), endMs: day(2, 15) }),
      ],
      quarter,
    );
    expect(rows.map((row) => row.map((item) => item.entry.id))).toEqual([["a"], ["b"]]);
  });

  test("a flag claims room for its label, so a bar right after it moves to a second row", () => {
    const rows = layoutLane(
      [
        entry({ id: "flag", startMs: day(2, 1), endMs: undefined }),
        entry({ id: "bar", startMs: day(2, 3), endMs: day(2, 20) }),
      ],
      quarter,
    );
    expect(rows).toHaveLength(2);
  });
});
