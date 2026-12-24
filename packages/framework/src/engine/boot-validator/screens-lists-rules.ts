import type { BootRuleTable } from "./boot-rule.ts";

export const LIST_SCREEN_RULES = {
  listScreenIdUnresolved: {
    id: "list/screen-id-unresolved",
    summary: "listScreenId names a mounted screen.",
    fix: "Fix the listScreenId or mount the list screen.",
  },
  screenNoNavEntry: {
    id: "list/screen-unreachable",
    summary: "A screen without a nav entry has a resolvable list, or is marked dormant.",
    fix: "Declare listScreenId, add a standalone r.nav() pointing at it, or set dormant: true.",
  },
  relatedReadOnlyWithRowInteraction: {
    id: "list/related-read-only-with-row-interaction",
    summary: "A readOnly relatedList section declares no rowClick or rowActions.",
    fix: "Remove readOnly or the row interaction.",
  },
  relatedRowClickNoDetail: {
    id: "list/related-row-click-no-detail",
    summary: "A relatedList rowClick entity target has a screen declaring detailFor for it.",
    fix: "Add detailFor to the screen that shows the entity.",
  },
  emptyStateActionParams: {
    id: "list/empty-state-action-params",
    summary:
      "Empty-state actions set no params, because an empty list has no row to read them from.",
    fix: "Remove the params.",
  },
  relatedToolbarVisibleWhen: {
    id: "list/related-toolbar-visible-when",
    summary: "relatedList toolbarActions use visible instead of visibleWhen.",
    fix: "Use visible, a condition on the enclosing record.",
  },
  relatedToolbarDisabledQuery: {
    id: "list/related-toolbar-disabled-query",
    summary: "relatedList toolbarActions set disabled: true, never a query gate.",
    fix: "Use disabled: true, or move the action to an entityList or projectionList toolbar.",
  },
  columnEditInvalid: {
    id: "list/column-edit-invalid",
    summary:
      "A column's edit is set on a relatedList column or a header.statusEdit only and names a registered write handler and a select field of the entity.",
    fix: "Set edit on a relatedList column or header.statusEdit with an entity, point it at a registered write handler and a select field, or remove it.",
  },
  dateOnlyAfterDaysInvalid: {
    id: "list/date-only-after-days-invalid",
    summary: "A column's dateOnlyAfterDays is a non-negative whole number of days.",
    fix: "Set dateOnlyAfterDays to 0 or a positive integer.",
  },
  dateOnlyAfterDaysWrongType: {
    id: "list/date-only-after-days-wrong-type",
    summary:
      "dateOnlyAfterDays sits on a timestamp, locatedTimestamp or date column or a relativeTime column.",
    fix: "Remove dateOnlyAfterDays from the column or point it at a timestamp, locatedTimestamp or date field.",
  },
  columnSortableInert: {
    id: "list/column-sortable-inert",
    summary: "A column only sets sortable where the screen type honors it.",
    fix: "Remove sortable from the column.",
  },
  columnRendererReactNotObject: {
    id: "list/column-renderer-react-not-object",
    summary: "A column renderer's react branch is an object.",
    fix: 'Use { react: { __component: "Name" } }.',
  },
  columnRendererComponentInvalid: {
    id: "list/column-renderer-component-invalid",
    summary: "A column renderer's react.__component is a non-empty string.",
    fix: "Set react.__component to the name of a client columnRenderers entry.",
  },
  relativeTimeOptionsInvalid: {
    id: "list/relative-time-options-invalid",
    summary:
      "relativeTime format options (style, absoluteAfterDays, withTime, timeZone) are valid.",
    fix: "Use style long, short or narrow, an integer absoluteAfterDays of at least 1 and a boolean withTime and an IANA timeZone.",
  },
  enumOptionTonesInvalid: {
    id: "list/enum-option-tones-invalid",
    summary: "enumOption column tones are known select option tones.",
    fix: "Use only the allowed tones (SELECT_OPTION_TONES).",
  },
  booleanTonesInvalid: {
    id: "list/boolean-tones-invalid",
    summary:
      "boolean column trueTone/falseTone is a known select option tone and has its own label.",
    fix: "Set trueLabel with trueTone and falseLabel with falseTone, and use only the allowed tones (SELECT_OPTION_TONES).",
  },
  formatSpecOptionsInvalid: {
    id: "list/format-spec-options-invalid",
    summary:
      "currency amountIn is minor or major, and minimumFractionDigits/maximumFractionDigits are integers from 0 to 20 with min not above max.",
    fix: 'Set amountIn to "minor" or "major" and the fraction digits to integers within range.',
  },
  refTargetFeatureNotMounted: {
    id: "list/ref-target-feature-not-mounted",
    summary: "An entity reference target belongs to a mounted feature.",
    fix: "Mount the feature and declare it in r.requires({ features }).",
  },
  refTargetEntityUnknown: {
    id: "list/ref-target-entity-unknown",
    summary: "An entity reference target resolves to a registered entity.",
    fix: "Name an entity the target feature registers.",
  },
  facetDuplicate: {
    id: "list/facet-duplicate",
    summary: "Each facet field is declared once.",
    fix: "Declare each facet field once.",
  },
  facetUnknownColumn: {
    id: "list/facet-unknown-column",
    summary: "A non-reference facet names a declared column.",
    fix: "Name a declared column or add the column.",
  },
  facetParamOnRelatedList: {
    id: "list/facet-param-on-related-list",
    summary:
      'A facet of type "param" belongs to a projectionList; a relatedList section ignores it.',
    fix: "Remove the param facet or move it to a projectionList screen.",
  },
  facetOptionTonesWithoutRecord: {
    id: "list/facet-option-tones-without-record",
    summary:
      "optionTonesField reads the enclosing detail record, so only a relatedList facet sets it; a projectionList has no record.",
    fix: "Remove optionTonesField or move the facet to a relatedList section.",
  },
  facetSelectNoOptions: {
    id: "list/facet-select-no-options",
    summary: "A select facet declares at least one option.",
    fix: "Declare at least one option.",
  },
  facetQueryUnregistered: {
    id: "list/facet-query-unregistered",
    summary: "A reference facet loads its options from a registered query handler.",
    fix: "Register the entity's list handler (defineEntityListHandler).",
  },
} as const satisfies BootRuleTable;
