import type { ListFacetSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Translate } from "../headless/index.ts";
import { isFacetI18nKey } from "./list-facets.ts";

// A resolved dateRange facet. Kept out of ResolvedFacetSpec because it shares
// nothing with the option-dropdown facets: no options, no `filters` entry —
// the two bounds travel as named top-level query params.
export type ResolvedDateRangeFacet = {
  readonly field: string;
  readonly label: string;
  readonly fromParam: string;
  readonly toParam: string;
};

export type DateRangeBound = "from" | "to";

export type DateRangeValue = { readonly from: string; readonly to: string };

export function resolveDateRangeFacets(
  facets: readonly ListFacetSpec[] | undefined,
  translate: Translate,
): ResolvedDateRangeFacet[] {
  if (facets === undefined) return [];
  return facets.flatMap((facet): ResolvedDateRangeFacet[] =>
    facet.type === "dateRange"
      ? [
          {
            field: facet.field,
            label: isFacetI18nKey(facet.label) ? translate(facet.label) : facet.label,
            fromParam: facet.params.from,
            toParam: facet.params.to,
          },
        ]
      : [],
  );
}

// The bounds live in the same `<screenId>.f.<key>` URL namespace the option
// facets use, so setFilter's page-reset and clearFilters cover them for free.
// buildFilterPayload drops them again: a dotted key resolves to no facet
// type, which is its "unknown field" case.
export function dateRangeUrlField(field: string, bound: DateRangeBound): string {
  return `${field}.${bound}`;
}

export function readDateRange(
  urlFilters: Readonly<Record<string, readonly string[]>>,
  field: string,
): DateRangeValue {
  return {
    from: urlFilters[dateRangeUrlField(field, "from")]?.[0] ?? "",
    to: urlFilters[dateRangeUrlField(field, "to")]?.[0] ?? "",
  };
}

// Keeps from <= to by pushing the opposite bound along, so an inverted range
// can't reach the server and trip a handler's `from <= to` refine (a 422 the
// user would see as a broken list, not as a correction).
export function clampDateRange(
  current: DateRangeValue,
  bound: DateRangeBound,
  value: string,
): DateRangeValue {
  if (bound === "from") {
    const to = current.to !== "" && value !== "" && value > current.to ? value : current.to;
    return { from: value, to };
  }
  const from = current.from !== "" && value !== "" && value < current.from ? value : current.from;
  return { from, to: value };
}

function parsePlainDate(date: string): Temporal.PlainDate | null {
  try {
    return Temporal.PlainDate.from(date);
  } catch {
    return null;
  }
}

// A calendar date covers a whole day in the viewer's zone: "from the 14th"
// starts at that day's first instant, "to the 14th" includes everything up to
// its last. Going through the next day's start keeps both ends right across a
// DST boundary, where the day is not 24h long.
function dayBoundInstant(date: string, bound: DateRangeBound, timeZone: string): string | null {
  // Half-typed or hand-crafted URL value — drop the bound rather than send
  // something the handler's ISO-datetime schema would reject.
  const plainDate = parsePlainDate(date);
  if (plainDate === null) return null;
  const dayStart = plainDate.toZonedDateTime(timeZone).toInstant();
  if (bound === "from") return dayStart.toString();
  const nextDayStart = plainDate.add({ days: 1 }).toZonedDateTime(timeZone).toInstant();
  return nextDayStart.subtract({ nanoseconds: 1 }).toString();
}

// A shared or hand-built URL can carry from > to; the handler's `from <= to`
// refine would answer 422, so the bounds are put in order before conversion.
function swapInvertedRange(range: DateRangeValue): DateRangeValue {
  // Comparing raw strings would swap a valid bound against garbage and flip the filter's meaning.
  const from = parsePlainDate(range.from);
  const to = parsePlainDate(range.to);
  const inverted = from !== null && to !== null && Temporal.PlainDate.compare(from, to) > 0;
  return inverted ? { from: range.to, to: range.from } : range;
}

export function buildDateRangePayload(
  specs: readonly ResolvedDateRangeFacet[],
  urlFilters: Readonly<Record<string, readonly string[]>>,
  timeZone: string,
): Record<string, string> {
  return Object.fromEntries(
    specs.flatMap((spec) => {
      const range = swapInvertedRange(readDateRange(urlFilters, spec.field));
      return (["from", "to"] as const).flatMap((bound) => {
        const value = range[bound];
        const instant = value === "" ? null : dayBoundInstant(value, bound, timeZone);
        return instant === null ? [] : [[spec[`${bound}Param`], instant]];
      });
    }),
  );
}
