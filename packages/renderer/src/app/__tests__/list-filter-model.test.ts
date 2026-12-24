// The pure parts of list filters: calendar days to instants, and whether a list is narrowed.

import { describe, expect, test } from "bun:test";
import type { ListFacetSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  buildDateRangePayload,
  clampDateRange,
  readDateRange,
  resolveDateRangeFacets,
} from "../list-date-range-facets.ts";
import { isListNarrowed } from "../list-empty-content.ts";
import { resolveProjectionFacetSpecs } from "../list-facets.ts";

const translate = (key: string) => key;

// A day has no time and `createdAt` is an instant: "to the 14th" means through the end of the 14th
// in the viewer's zone.
describe("date range facet", () => {
  const VIENNA = "Europe/Vienna";
  const facetWith = (from: string, to: string): readonly ListFacetSpec[] => [
    { type: "dateRange", field: "createdAt", label: "when", params: { from, to } },
  ];
  const bounds = (from?: string, to?: string) => ({
    ...(from && { "createdAt.from": [from] }),
    ...(to && { "createdAt.to": [to] }),
  });
  const payload = (filters: Record<string, readonly string[]>, timeZone = VIENNA) =>
    buildDateRangePayload(
      resolveDateRangeFacets(facetWith("from", "to"), translate),
      filters,
      timeZone,
    );

  test("resolves the declared param names and is no dropdown facet", () => {
    expect(resolveDateRangeFacets(facetWith("since", "until"), translate)).toEqual([
      { field: "createdAt", label: "when", fromParam: "since", toParam: "until" },
    ]);
    expect(resolveProjectionFacetSpecs(facetWith("from", "to"), translate, "audit")).toEqual([]);
  });

  test("reads both bounds out of the URL filters", () => {
    expect(readDateRange(bounds("2020-06-10", "2020-06-14"), "createdAt")).toEqual({
      from: "2020-06-10",
      to: "2020-06-14",
    });
    expect(readDateRange({}, "createdAt")).toEqual({ from: "", to: "" });
  });

  const june14End = "2020-06-14T21:59:59.999999999Z";
  test.each([
    ["both bounds", bounds("2020-06-10", "2020-06-14"), VIENNA, "2020-06-09T22:00:00Z", june14End],
    ["only from", bounds("2020-06-10"), VIENNA, "2020-06-09T22:00:00Z", undefined],
    ["only to", bounds(undefined, "2020-06-14"), VIENNA, undefined, june14End],
    ["no bound", {}, VIENNA, undefined, undefined],
    ["half-typed and garbage values", bounds("2020-06", "nonsense"), VIENNA, undefined, undefined],
    [
      "an inverted URL, put in order",
      bounds("2020-06-20", "2020-06-01"),
      VIENNA,
      "2020-05-31T22:00:00Z",
      "2020-06-20T21:59:59.999999999Z",
    ],
    [
      "garbage beside a valid bound, not swapped",
      bounds("nonsense", "2020-06-01"),
      VIENNA,
      undefined,
      "2020-06-01T21:59:59.999999999Z",
    ],
    ["the viewer's zone", bounds("2020-06-10"), "UTC", "2020-06-10T00:00:00Z", undefined],
    [
      // 23 hours long: a plain +24h would reach into the 30th.
      "the day the clock jumps forward",
      bounds("2020-03-29", "2020-03-29"),
      VIENNA,
      "2020-03-28T23:00:00Z",
      "2020-03-29T21:59:59.999999999Z",
    ],
  ])("sends %s", (_what, filters, timeZone, from, to) => {
    expect(payload(filters, timeZone)).toStrictEqual({ ...(from && { from }), ...(to && { to }) });
  });

  test.each([
    ["an event at 23:59 of the last day is inside", "2020-06-14T23:59:00", true],
    ["the first moment of the next day is outside", "2020-06-15T00:00:00", false],
  ])("%s", (_what, localTime, isInside) => {
    const { from = "", to = "" } = payload(bounds("2020-06-14", "2020-06-14"));
    const event = Temporal.ZonedDateTime.from(`${localTime}[${VIENNA}]`).toInstant();
    expect(Temporal.Instant.compare(event, Temporal.Instant.from(from))).toBeGreaterThan(0);
    // The handler filters with `lte`, so the last instant of the day counts.
    expect(Temporal.Instant.compare(event, Temporal.Instant.from(to)) <= 0).toBe(isInside);
  });

  test.each([
    ["a from past the end pushes the end", "01", "10", "from", "20", "20", "20"],
    ["a to before the start pulls the start", "10", "20", "to", "01", "01", "01"],
    ["a valid bound leaves the other alone", "01", "20", "from", "05", "05", "20"],
  ] as const)("%s", (_what, from, to, bound, picked, newFrom, newTo) => {
    const june = (day: string) => `2020-06-${day}`;
    expect(clampDateRange({ from: june(from), to: june(to) }, bound, june(picked))).toEqual({
      from: june(newFrom),
      to: june(newTo),
    });
  });

  test("clearing a bound never drags the other one with it", () => {
    const range = { from: "2020-06-10", to: "2020-06-20" };
    expect(clampDateRange(range, "from", "")).toEqual({ from: "", to: "2020-06-20" });
    expect(clampDateRange(range, "to", "")).toEqual({ from: "2020-06-10", to: "" });
  });
});

test.each<
  [string, string, Record<string, string[]>, Record<string, string[]> | undefined, boolean]
>([
  ["a search term", "acme", {}, undefined, true],
  ["a blank search term", "  ", {}, undefined, false],
  ["a filter without a default", "", { status: ["open"] }, undefined, true],
  ["an untouched default filter", "", { status: ["active"] }, { status: ["active"] }, false],
  ["a changed default filter", "", { status: ["ended"] }, { status: ["active"] }, true],
  ["a cleared default filter", "", { status: [] }, { status: ["active"] }, true],
  ["an empty selection without a default", "", { status: [] }, undefined, false],
])("%s narrows the list or not", (_what, search, filters, defaults, isNarrowed) => {
  expect(isListNarrowed(search, filters, defaults)).toBe(isNarrowed);
});
