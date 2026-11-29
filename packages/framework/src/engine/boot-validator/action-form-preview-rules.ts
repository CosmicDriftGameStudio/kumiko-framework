import type { BootRuleTable } from "./boot-rule.ts";

export const ACTION_FORM_PREVIEW_RULES = {
  fieldUnknown: {
    id: "action-form-preview/field-unknown",
    summary: "preview.fields names fields of the form.",
    fix: "Name an existing field of the form, or drop fields to send all of them.",
  },
  labelMissing: {
    id: "action-form-preview/label-missing",
    summary: "Every preview fact and list column has a label.",
    fix: "Add label: the i18n key of the fact or column header.",
  },
  listFieldMissing: {
    id: "action-form-preview/list-field-missing",
    summary: "preview.list names the result field of its rows and at least one column.",
    fix: "Set list.field to the array in the query result and list the columns to show.",
  },
  footerColumnUnknown: {
    id: "action-form-preview/footer-column-unknown",
    summary:
      "Every preview.list.footer cell names a column of the list other than the first, which holds the footer label.",
    fix: "Use the field of a later list column as the cells key, or drop the cell.",
  },
  sectionUnknown: {
    id: "action-form-preview/section-unknown",
    summary: "preview.section names a fields section of the layout.",
    fix: "Give a layout section that id, or drop section to show the preview below the form.",
  },
  listDisplayColumns: {
    id: "action-form-preview/list-display-columns",
    summary: 'preview.display "list" with a list needs exactly two columns and no footer.',
    fix: 'Give list two columns (name, value) and drop footer, or use display "tiles".',
  },
  placementWithSection: {
    id: "action-form-preview/placement-with-section",
    summary: "preview.placement and preview.section exclude each other.",
    fix: "Drop section to place the panel above the fields, or drop placement.",
  },
  reasonWithoutGate: {
    id: "action-form-preview/reason-without-gate",
    summary: "preview.submitDisabledReasonField needs preview.submitDisabledField.",
    fix: "Set submitDisabledField to the result field that locks the submit, or drop the reason field.",
  },
  empty: {
    id: "action-form-preview/empty",
    summary: "A preview shows facts or a list.",
    fix: "Add facts or list, or remove preview.",
  },
} as const satisfies BootRuleTable;
