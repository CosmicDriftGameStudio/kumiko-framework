import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  entryDisplayKind,
  entryLabelSide,
  lanesForView,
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
    entityId: undefined,
    params: undefined,
    clientAction: undefined,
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
  const parse = (answer: unknown, timeZone = "UTC") => parseLaneAnswer(answer, timeZone);

  test("a date-only end counts through the end of that day", () => {
    const parsed = parse({
      rows: [{ id: "a", start: "2027-02-01", end: "2027-02-10", title: "A", kind: "bar" }],
    });
    expect(parsed?.entries[0]?.startMs).toBe(day(2, 1));
    expect(parsed?.entries[0]?.endMs).toBe(day(2, 10) + DAY_MS);
  });

  test("carries entityId, params and clientAction of a row", () => {
    const parsed = parse({
      rows: [
        {
          id: "staffel:7",
          start: "2027-02-01",
          end: "2027-02-10",
          title: "A",
          kind: "bar",
          screen: "season-detail",
          entityId: "7",
          params: { tab: "episodes" },
          clientAction: { action: "plan:fill", payload: { day: "2027-02-01" } },
        },
        { id: "b", start: "2027-02-01", title: "B", kind: "flag" },
      ],
    });
    expect(parsed?.entries[0]).toMatchObject({
      entityId: "7",
      params: { tab: "episodes" },
      clientAction: { action: "plan:fill", payload: { day: "2027-02-01" } },
    });
    expect(parsed?.entries[1]).toMatchObject({
      entityId: undefined,
      params: undefined,
      clientAction: undefined,
    });
  });

  test("an answer without a rows list breaks the contract", () => {
    expect(parse({})).toBeUndefined();
    expect(parse({ rows: "nope" })).toBeUndefined();
  });

  describe("rows that break the row contract", () => {
    let warn: ReturnType<typeof spyOn>;
    beforeEach(() => {
      warn = spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => warn.mockRestore());

    const good = { id: "good", start: "2027-02-01", title: "Good", kind: "flag" };

    test.each([
      [
        "non-string params",
        { id: "a", start: "2027-02-01", title: "A", kind: "flag", params: { tab: 1 } },
      ],
      [
        "a clientAction without a name",
        { id: "a", start: "2027-02-01", title: "A", kind: "flag", clientAction: { action: "" } },
      ],
      ["an unparsable start", { id: "a", start: "nope", title: "A", kind: "bar" }],
      ["an unknown kind", { id: "a", start: "2027-02-01", title: "A", kind: "wide" }],
      ["an unknown tone", { id: "a", start: "2027-02-01", title: "A", kind: "bar", tone: "pink" }],
      [
        "an end before the start",
        { id: "a", start: "2027-02-10", end: "2027-02-01T00:00:00Z", title: "A", kind: "bar" },
      ],
    ])("%s is dropped and reported, the valid rows stay", (_name, bad) => {
      const parsed = parse({ rows: [good, bad] });
      expect(parsed?.entries.map((entry) => entry.id)).toEqual(["good"]);
      expect(parsed?.rejectedRowCount).toBe(1);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain("row 1");
    });

    test("a clean answer reports nothing", () => {
      expect(parse({ rows: [good] })?.rejectedRowCount).toBe(0);
      expect(warn).not.toHaveBeenCalled();
    });
  });

  test("a date-time with equal start and end is a point in time, not a rejected row", () => {
    const parsed = parse({
      rows: [
        {
          id: "a",
          start: "2027-02-01T10:00:00Z",
          end: "2027-02-01T10:00:00Z",
          title: "A",
          kind: "bar",
        },
      ],
    });
    expect(parsed?.rejectedRowCount).toBe(0);
    expect(parsed?.entries[0]).toMatchObject({
      startMs: Date.UTC(2027, 1, 1, 10),
      endMs: undefined,
    });
  });

  test("accepts an instant with offset or Z but rejects a date-time without offset", () => {
    const parseStart = (start: string) =>
      parse({ rows: [{ id: "a", start, title: "A", kind: "flag" }] });

    expect(parseStart("2027-02-01T10:00:00Z")?.entries[0]?.startMs).toBe(Date.UTC(2027, 1, 1, 10));
    expect(parseStart("2027-02-01T10:00:00+02:00")?.entries[0]?.startMs).toBe(
      Date.UTC(2027, 1, 1, 8),
    );
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    expect(parseStart("2027-02-01T10:00:00")?.entries).toEqual([]);
    warn.mockRestore();
  });

  test("an instant shortly after local midnight stays on its calendar day in the user's zone", () => {
    const start = (text: string, timeZone: string) =>
      parse({ rows: [{ id: "a", start: text, title: "A", kind: "flag" }] }, timeZone)?.entries[0]
        ?.startMs;

    // 2027-03-01 00:30 in Berlin is still 2027-02-28 in UTC; the axis day must be March 1st.
    expect(start("2027-03-01T00:30:00+01:00", "Europe/Berlin")).toBe(Date.UTC(2027, 2, 1, 0, 30));
    expect(start("2027-02-28T23:30:00Z", "Europe/Berlin")).toBe(Date.UTC(2027, 2, 1, 0, 30));
    expect(start("2027-02-28T23:30:00Z", "UTC")).toBe(Date.UTC(2027, 1, 28, 23, 30));
    expect(start("2027-03-01T00:30:00+01:00", "America/New_York")).toBe(
      Date.UTC(2027, 1, 28, 18, 30),
    );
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

describe("layoutLane with measured labels", () => {
  const quarter = timelineWindow("quarter", day(2, 1));
  // 17 weeks = 119 days: one week is 5.88 % of the track.
  const weeklyPins = [0, 1, 2].map((week) =>
    entry({ id: `pin${week}`, startMs: day(2, 1) + week * 7 * DAY_MS, endMs: undefined }),
  );

  test("weekly pins whose measured label is shorter than a week share one row", () => {
    const measure = () => ({ titlePercent: 3, labelPercent: 5 });
    expect(layoutLane(weeklyPins, quarter, measure)).toHaveLength(1);
  });

  test("the same pins without a measurement reserve 10 % each and stack", () => {
    expect(layoutLane(weeklyPins, quarter).length).toBeGreaterThan(1);
  });

  test("a label wider than a week pushes the next pin into a second row", () => {
    const measure = () => ({ titlePercent: 3, labelPercent: 9 });
    expect(layoutLane(weeklyPins, quarter, measure).length).toBeGreaterThan(1);
  });
});

describe("entryLabelSide with measured labels", () => {
  const quarter = timelineWindow("quarter", day(2, 1));
  const nineDays = entry({ id: "xmas", startMs: day(2, 1), endMs: day(2, 10) });

  test("a 9-day bar carries a title that fits and moves it beside the bar when it does not", () => {
    expect(entryLabelSide(nineDays, quarter, () => ({ titlePercent: 6, labelPercent: 12 }))).toBe(
      "inside",
    );
    expect(entryLabelSide(nineDays, quarter, () => ({ titlePercent: 9, labelPercent: 12 }))).toBe(
      "right",
    );
  });

  test("a label that would run past the right edge flips to the left", () => {
    const late = entry({ id: "late", startMs: day(5, 20), endMs: undefined });
    expect(entryLabelSide(late, quarter, () => ({ titlePercent: 5, labelPercent: 20 }))).toBe(
      "left",
    );
  });
});

describe("lanesForView", () => {
  const lanes = [
    { id: "all", label: "A", query: "q" },
    { id: "wide", label: "B", query: "q", views: ["quarter", "month"] as const },
  ];

  test("a lane with views shows only in those, one without shows everywhere", () => {
    expect(lanesForView(lanes, "year").map((lane) => lane.id)).toEqual(["all"]);
    expect(lanesForView(lanes, "quarter").map((lane) => lane.id)).toEqual(["all", "wide"]);
  });
});

describe("layoutLane: pins close together", () => {
  test("two pins 6 days apart with short labels share a row at 1175px over 119 days", () => {
    const quarter = timelineWindow("quarter", day(1, 20));
    const trackPx = 1175;
    // "YT F8" at 11px is about 30px, plus the 18px of dot, gap and padding: 48px = 4.1 % < 6/119 = 5.0 %.
    const measure = () => ({
      titlePercent: (40 / trackPx) * 100,
      labelPercent: (48 / trackPx) * 100,
    });
    const pins = [0, 6].map((offset) =>
      entry({
        id: `p${offset}`,
        startMs: quarter.startMs + (14 + offset) * DAY_MS,
        endMs: undefined,
      }),
    );
    expect(layoutLane(pins, quarter, measure)).toHaveLength(1);
  });
});
