// Split from kumiko-screen.tsx: related-list-section.tsx renders through
// kumiko-screen.tsx, so importing this back from there would be a require cycle.

import type { EntityListFacetConfig, ListFacetSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import { parseRefTarget } from "@cosmicdrift/kumiko-framework/ui-types";
import { LIST_BADGE_TONES, type ListBadgeTone } from "@cosmicdrift/kumiko-types/screen";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { isOneOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Translate } from "../headless/index.ts";
import type { DataTableFacet, DataTableFacetChip } from "../primitives.tsx";
import { type FacetValueCounts, facetChipCount } from "./facet-value-counts.ts";
import type { ReferenceFacetState } from "./reference-facet-bridge.tsx";

// One resolved facet, independent of where the type info came from — an
// entity field (entityList) or an explicit ListFacetSpec (projectionList,
// relatedList). Shared by buildFilterFacets/buildFilterPayload so all list
// screens build filters and facet UI through one code path.
export type ResolvedFacetSpec = {
  readonly field: string;
  readonly type: "select" | "boolean" | "reference";
  readonly label: string;
  /** Empty for a "reference" facet until `ReferenceFacetBridges` resolves it
   *  at render time, unlike select/boolean's author-declared options. */
  readonly options: readonly {
    readonly value: string;
    readonly label: string;
    readonly tone?: ListBadgeTone;
  }[];
  /** Select facets only: chips with an "All" chip, or a segment toggle, instead of the dropdown. */
  readonly display?: "chips" | "segment";
  /** Translated label of the "All" chip that `display` adds; `false` adds none. */
  readonly allLabel?: string | false;
  /** Field of the enclosing record holding `{ [optionValue]: ListBadgeTone }`. */
  readonly optionTonesField?: string;
  /** Present only for a "reference" facet — the resolved lookup target
   *  `ReferenceFacetBridges` needs to fetch its options. */
  readonly reference?: {
    readonly refEntity: string;
    readonly refFeature: string;
    readonly labelField: string;
    /** Author handler that serves the options instead of the entity list. */
    readonly optionsQuery?: string;
  };
  readonly narrowPlacement?: "behind-filter";
  /** Reference facets only: set once the bridge resolved it. Makes the facet searchable. */
  readonly onSearchChange?: (query: string) => void;
  readonly searching?: boolean;
};

// Fills in a "reference" spec's initially-empty `options` from the
// field-keyed options ReferenceFacetBridges resolved, shared by every caller.
export function mergeReferenceFacetOptions(
  specs: readonly ResolvedFacetSpec[],
  stateByField: Readonly<Record<string, ReferenceFacetState>>,
): ResolvedFacetSpec[] {
  return specs.map((spec) => {
    const state = stateByField[spec.field];
    return spec.reference !== undefined && state !== undefined
      ? {
          ...spec,
          options: state.options,
          onSearchChange: state.onSearchChange,
          searching: state.searching,
        }
      : spec;
  });
}

function facetBase(spec: ResolvedFacetSpec): DataTableFacet {
  return {
    field: spec.field,
    label: spec.label,
    options: spec.options,
    ...(spec.narrowPlacement !== undefined && { narrowPlacement: spec.narrowPlacement }),
    ...(spec.onSearchChange !== undefined && { onSearchChange: spec.onSearchChange }),
    ...(spec.searching !== undefined && { searching: spec.searching }),
  };
}

// The record's map wins over the option's static tone; a value that is no tone word is ignored.
function optionToneOf(
  spec: ResolvedFacetSpec,
  option: ResolvedFacetSpec["options"][number],
  record: Readonly<Record<string, unknown>> | undefined,
): ListBadgeTone | undefined {
  const map = spec.optionTonesField === undefined ? undefined : record?.[spec.optionTonesField];
  const fromRecord = propertyOf(map, option.value);
  return isOneOf(LIST_BADGE_TONES, fromRecord) ? fromRecord : option.tone;
}

function facetWithChoiceDisplay(
  spec: ResolvedFacetSpec,
  record: Readonly<Record<string, unknown>> | undefined,
): DataTableFacet {
  const base = facetBase(spec);
  if (spec.display === undefined) return base;
  return {
    ...base,
    chips: [
      ...(spec.allLabel === false
        ? []
        : [{ id: ALL_CHIP_ID, label: spec.allLabel ?? "", values: [] }]),
      ...spec.options.map((option) => {
        const tone = optionToneOf(spec, option, record);
        return {
          id: option.value,
          label: option.label,
          values: [option.value],
          ...(tone !== undefined && { tone }),
        };
      }),
    ],
    ...(spec.display === "segment" && { display: "segment" as const }),
  };
}

const ALL_CHIP_ID = "__all";

/** `record` is the enclosing detail record of a relatedList; it feeds `optionTonesField`. */
export function buildFilterFacets(
  specs: readonly ResolvedFacetSpec[],
  record?: Readonly<Record<string, unknown>>,
): DataTableFacet[] {
  return specs.map((spec) => facetWithChoiceDisplay(spec, record));
}

type FacetConfigByField = Readonly<Record<string, EntityListFacetConfig | false>>;

// Chips are the field's own options plus the declared extra choices
// ("Running" bundle, "All"), in the order the config's `position` asks for.
export function buildFacetChips(
  spec: ResolvedFacetSpec,
  config: EntityListFacetConfig,
  translate: Translate,
): DataTableFacetChip[] {
  const extras = config.extraOptions ?? [];
  const toChip = (extra: (typeof extras)[number]): DataTableFacetChip => ({
    id: extra.id,
    label: translate(extra.label),
    values: extra.values,
    ...(extra.separatorAfter === true && { separatorAfter: true }),
  });
  return [
    ...extras.filter((extra) => extra.position !== "end").map(toChip),
    ...spec.options.map((option) => ({
      id: option.value,
      label: option.label,
      values: [option.value],
    })),
    ...extras.filter((extra) => extra.position === "end").map(toChip),
  ];
}

// entityList facet controls: `false` drops the control, `display: "chips"`
// turns it into toggle chips; counts (when requested) are merged in by chip.
export function buildEntityFilterFacets(
  specs: readonly ResolvedFacetSpec[],
  configs: FacetConfigByField | undefined,
  translate: Translate,
  valueCounts: Readonly<Record<string, FacetValueCounts>>,
): DataTableFacet[] {
  const out: DataTableFacet[] = [];
  for (const spec of specs) {
    const config = configs?.[spec.field];
    if (config === false) continue;
    const base = {
      ...facetBase(spec),
      ...(config?.narrowPlacement !== undefined && { narrowPlacement: config.narrowPlacement }),
    };
    if (config?.display !== "chips") {
      out.push(base);
      continue;
    }
    const fieldCounts = Object.hasOwn(valueCounts, spec.field)
      ? valueCounts[spec.field]
      : undefined;
    out.push({
      ...base,
      chips: buildFacetChips(spec, config, translate).map((chip) =>
        fieldCounts === undefined
          ? chip
          : { ...chip, count: facetChipCount(fieldCounts, chip.values) },
      ),
      ...(config.showCounts === true && { showCounts: true }),
      ...(config.hideEmpty === true && { hideEmpty: true }),
    });
  }
  return out;
}

// One field, one grouped count; the field's own selection stays out, the other facets apply.
export function countedFacetFields(
  specs: readonly ResolvedFacetSpec[],
  configs: FacetConfigByField | undefined,
): string[] {
  return specs
    .filter((spec) => {
      const config = configs?.[spec.field];
      return (
        config !== undefined &&
        config !== false &&
        config.display === "chips" &&
        (config.showCounts === true || config.hideEmpty === true)
      );
    })
    .map((spec) => spec.field);
}

// `defaultFilters` values are option values or a boolean; the URL-state shape
// is string[] (booleans as "true"/"false", like buildFilterPayload expects).
export function normalizeDefaultFilters(
  defaults: Readonly<Record<string, readonly string[] | boolean>> | undefined,
): Readonly<Record<string, readonly string[]>> {
  if (defaults === undefined) return {};
  return Object.fromEntries(
    Object.entries(defaults).map(([field, value]) => [
      field,
      typeof value === "boolean" ? [String(value)] : value,
    ]),
  );
}

// User-selected faceted filters from URL-state → payload.filters. Boolean
// fields coerce "true"/"false" strings to real booleans (DB column is
// boolean); everything else stays string[] under op:"in" (multi-select
// semantics). `typeOf` resolves a field to its known type string —
// undefined means "unknown field", so it's dropped (typo-safe: a stale/
// hand-crafted URL param for an undeclared field never reaches the
// server). Deliberately NOT gated on the field being a *facet* — entityList
// passes through any field present in entity.fields, matching its
// earlier behavior; only the boolean-coercion branch cares about type.

export function isFacetI18nKey(label: string): boolean {
  return !/\s/.test(label) && (label.includes(".") || label.includes(":"));
}

export function buildFilterPayload(
  urlFilters: Readonly<Record<string, readonly string[]>>,
  typeOf: (field: string) => string | undefined,
): { field: string; op: "in"; value: unknown }[] {
  const out: { field: string; op: "in"; value: unknown }[] = [];
  for (const [field, values] of Object.entries(urlFilters)) {
    if (values.length === 0) continue;
    // `id` is a base column (not a declared facet), allowed as an id-set
    // filter so a header-slot control — e.g. the tags TagFilter — can narrow
    // ANY list to a resolved set of row ids without the host declaring a facet.
    if (field === "id") {
      out.push({ field, op: "in", value: values });
      continue;
    }
    const type = typeOf(field);
    if (type === undefined) continue;
    const value = type === "boolean" ? values.map((v) => v === "true") : values;
    out.push({ field, op: "in", value });
  }
  return out;
}

// projectionList/relatedList adapter — neither has an entity/i18n convention
// to derive labels from, so ListFacetSpec carries every label explicitly.
// Labels may be raw display strings or i18n keys; run them
// through translate like entity facets (passthrough when the key is missing).
// `featureName` resolves a reference facet's `entity` target the same way
// ListColumnSpec.refEntity does (same-feature short name, or "feature:entity").
export function resolveProjectionFacetSpecs(
  facets: readonly ListFacetSpec[] | undefined,
  translate: Translate,
  featureName: string,
): ResolvedFacetSpec[] {
  if (facets === undefined) return [];
  const tr = (label: string): string => (isFacetI18nKey(label) ? translate(label) : label);
  // dateRange carries no option list and no `filters` entry — it resolves
  // through resolveDateRangeFacets into its own toolbar control instead.
  return facets.flatMap((facet): ResolvedFacetSpec[] => {
    if (facet.type === "dateRange" || facet.type === "param") return [];
    const placement =
      facet.narrowPlacement !== undefined ? { narrowPlacement: facet.narrowPlacement } : {};
    if (facet.type === "select") {
      return [
        {
          field: facet.field,
          type: "select",
          label: tr(facet.label),
          ...placement,
          ...(facet.display === "chips" || facet.display === "segment"
            ? {
                display: facet.display,
                allLabel:
                  facet.allLabel === false
                    ? false
                    : facet.allLabel === undefined
                      ? translate("kumiko.list.filter.all")
                      : tr(facet.allLabel),
              }
            : {}),
          ...(facet.optionTonesField !== undefined && { optionTonesField: facet.optionTonesField }),
          options: facet.options.map((opt) => ({
            value: opt.value,
            label: tr(opt.label),
            ...(opt.tone !== undefined && { tone: opt.tone }),
          })),
        },
      ];
    }
    if (facet.type === "boolean") {
      return [
        {
          field: facet.field,
          type: "boolean",
          label: tr(facet.label),
          ...placement,
          options: [
            { value: "true", label: tr(facet.trueLabel) },
            { value: "false", label: tr(facet.falseLabel) },
          ],
        },
      ];
    }
    const target = parseRefTarget(facet.entity, featureName);
    return [
      {
        field: facet.field,
        type: "reference",
        label: tr(facet.label),
        ...placement,
        options: [],
        reference: {
          refEntity: target.entityName,
          refFeature: target.featureName,
          labelField: facet.labelField ?? "id",
        },
      },
    ];
  });
}

// --- dateRange facet ---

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

// A calendar date covers a whole day in the viewer's zone: "from the 14th"
// starts at that day's first instant, "to the 14th" includes everything up to
// its last. Going through the next day's start keeps both ends right across a
// DST boundary, where the day is not 24h long.
function parsePlainDate(date: string): Temporal.PlainDate | null {
  try {
    return Temporal.PlainDate.from(date);
  } catch {
    return null;
  }
}

function dayBoundInstant(date: string, bound: DateRangeBound, timeZone: string): string | null {
  // Half-typed or hand-crafted URL value — drop the bound rather than send
  // something the handler's ISO-datetime schema would reject.
  const plainDate = parsePlainDate(date);
  if (plainDate === null) return null;
  const start = plainDate.toZonedDateTime(timeZone).toInstant();
  return bound === "from"
    ? start.toString()
    : plainDate
        .add({ days: 1 })
        .toZonedDateTime(timeZone)
        .toInstant()
        .subtract({
          nanoseconds: 1,
        })
        .toString();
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
  const out: Record<string, string> = {};
  for (const spec of specs) {
    const range = swapInvertedRange(readDateRange(urlFilters, spec.field));
    for (const [bound, param] of [
      ["from", spec.fromParam],
      ["to", spec.toParam],
    ] as const) {
      const value = range[bound];
      if (value === "") continue;
      const instant = dayBoundInstant(value, bound, timeZone);
      if (instant !== null) out[param] = instant;
    }
  }
  return out;
}
