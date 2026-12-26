// Split from kumiko-screen.tsx: related-list-section.tsx renders through
// kumiko-screen.tsx, so importing this back from there would be a require cycle.

import type { EntityListFacetConfig, ListFacetSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import { parseRefTarget } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  LIST_BADGE_TONES,
  type ListBadgeTone,
  type ScreenFilter,
} from "@cosmicdrift/kumiko-types/screen";
import { isOneOf, ownPropertyOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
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

function chipFacet(
  base: DataTableFacet,
  spec: ResolvedFacetSpec,
  config: EntityListFacetConfig,
  translate: Translate,
  valueCounts: Readonly<Record<string, FacetValueCounts>>,
): DataTableFacet {
  const fieldCounts = ownPropertyOf(valueCounts, spec.field);
  return {
    ...base,
    chips: buildFacetChips(spec, config, translate).map((chip) =>
      fieldCounts === undefined
        ? chip
        : { ...chip, count: facetChipCount(fieldCounts, chip.values) },
    ),
    ...(config.showCounts === true && { showCounts: true }),
    ...(config.hideEmpty === true && { hideEmpty: true }),
  };
}

// entityList facet controls: `false` drops the control, `display: "chips"`
// turns it into toggle chips; counts (when requested) are merged in by chip.
export function buildEntityFilterFacets(
  specs: readonly ResolvedFacetSpec[],
  configs: FacetConfigByField | undefined,
  translate: Translate,
  valueCounts: Readonly<Record<string, FacetValueCounts>>,
): DataTableFacet[] {
  return specs.flatMap((spec) => {
    const config = configs?.[spec.field];
    if (config === false) return [];
    const base = {
      ...facetBase(spec),
      ...(config?.narrowPlacement !== undefined && { narrowPlacement: config.narrowPlacement }),
    };
    return config?.display === "chips"
      ? [chipFacet(base, spec, config, translate, valueCounts)]
      : [base];
  });
}

function needsCounts(config: EntityListFacetConfig | false | undefined): boolean {
  if (config === undefined || config === false || config.display !== "chips") return false;
  return config.showCounts === true || config.hideEmpty === true;
}

// One field, one grouped count; the field's own selection stays out, the other facets apply.
export function countedFacetFields(
  specs: readonly ResolvedFacetSpec[],
  configs: FacetConfigByField | undefined,
): string[] {
  return specs.filter((spec) => needsCounts(configs?.[spec.field])).map((spec) => spec.field);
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

export function isFacetI18nKey(label: string): boolean {
  return !/\s/.test(label) && (label.includes(".") || label.includes(":"));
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
export function buildFilterPayload(
  urlFilters: Readonly<Record<string, readonly string[]>>,
  typeOf: (field: string) => string | undefined,
): { field: string; op: "in"; value: unknown }[] {
  return Object.entries(urlFilters).flatMap(
    ([field, values]): { field: string; op: "in"; value: unknown }[] => {
      if (values.length === 0) return [];
      // `id` is a base column (not a declared facet), allowed as an id-set
      // filter so a header-slot control — e.g. the tags TagFilter — can narrow
      // ANY list to a resolved set of row ids without the host declaring a facet.
      if (field === "id") return [{ field, op: "in", value: values }];
      const type = typeOf(field);
      if (type === undefined) return [];
      const value = type === "boolean" ? values.map((v) => v === "true") : values;
      return [{ field, op: "in", value }];
    },
  );
}

type FacetOfType<T extends ListFacetSpec["type"]> = Extract<ListFacetSpec, { type: T }>;

function selectFacetSpec(
  facet: FacetOfType<"select">,
  translate: Translate,
  tr: (label: string) => string,
): ResolvedFacetSpec {
  const allChipLabel = (): string | false => {
    if (facet.allLabel === false) return false;
    return facet.allLabel === undefined ? translate("kumiko.list.filter.all") : tr(facet.allLabel);
  };
  return {
    field: facet.field,
    type: "select",
    label: tr(facet.label),
    ...((facet.display === "chips" || facet.display === "segment") && {
      display: facet.display,
      allLabel: allChipLabel(),
    }),
    ...(facet.optionTonesField !== undefined && { optionTonesField: facet.optionTonesField }),
    options: facet.options.map((opt) => ({
      value: opt.value,
      label: tr(opt.label),
      ...(opt.tone !== undefined && { tone: opt.tone }),
    })),
  };
}

function booleanFacetSpec(
  facet: FacetOfType<"boolean">,
  tr: (label: string) => string,
): ResolvedFacetSpec {
  return {
    field: facet.field,
    type: "boolean",
    label: tr(facet.label),
    options: [
      { value: "true", label: tr(facet.trueLabel) },
      { value: "false", label: tr(facet.falseLabel) },
    ],
  };
}

function referenceFacetSpec(
  facet: FacetOfType<"reference">,
  tr: (label: string) => string,
  featureName: string,
): ResolvedFacetSpec {
  const target = parseRefTarget(facet.entity, featureName);
  return {
    field: facet.field,
    type: "reference",
    label: tr(facet.label),
    options: [],
    reference: {
      refEntity: target.entityName,
      refFeature: target.featureName,
      labelField: facet.labelField ?? "id",
    },
  };
}

/** A field the screen itself pins to one value leaves nothing to choose. */
export function withoutPinnedFacet<T extends { readonly field: string }>(
  facets: readonly T[],
  filter: ScreenFilter | undefined,
): readonly T[] {
  return filter?.op === "eq" ? facets.filter((facet) => facet.field !== filter.field) : facets;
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
      return [{ ...selectFacetSpec(facet, translate, tr), ...placement }];
    }
    if (facet.type === "boolean") return [{ ...booleanFacetSpec(facet, tr), ...placement }];
    return [{ ...referenceFacetSpec(facet, tr, featureName), ...placement }];
  });
}
