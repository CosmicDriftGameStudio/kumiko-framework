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
    summary: 'preview.display "list" with a list needs two or three columns and no footer.',
    fix: 'Give list two columns (name, value) or three (type, name, value) and drop footer, or use display "tiles".',
  },
  hideZeroOnCardType: {
    id: "action-form-preview/hide-zero-on-card-type",
    summary: "preview.list column hideZeroOnCard needs type number or money.",
    fix: "Set the column type to number or money, or drop hideZeroOnCard.",
  },
  cardTitleOption: {
    id: "action-form-preview/card-title-option",
    summary:
      "preview.list columns that become the phone card title take no emphasize or hideZeroOnCard.",
    fix: "Move the option to a later column, or drop it from the card title column (the first text column).",
  },
  selectColumnOptions: {
    id: "action-form-preview/select-column-options",
    summary: 'A preview.list column of type "select" lists its options, and only it does.',
    fix: "Give the select column options: [{ value, label }], or set another type, or drop options.",
  },
  emptyTextBlank: {
    id: "action-form-preview/empty-text-blank",
    summary: "preview.list.emptyText is a non-empty text or false.",
    fix: "Set emptyText to an i18n key or text, to false to hide the empty list, or drop it.",
  },
  lockedReasonBlank: {
    id: "action-form-preview/locked-reason-blank",
    summary: "preview.lockedWhileIncomplete names the reason i18n key.",
    fix: "Set lockedWhileIncomplete.reasonI18nKey to the i18n key of the sentence, or drop lockedWhileIncomplete.",
  },
  typeToConfirmBlank: {
    id: "action-form-preview/type-to-confirm-blank",
    summary: "actionForm typeToConfirm is a non-empty string or names a form field.",
    fix: "Give typeToConfirm the text to type, or { field } of a form field.",
  },
  typeToConfirmFieldType: {
    id: "action-form-preview/type-to-confirm-field-type",
    summary: "actionForm typeToConfirm.field names a text field.",
    fix: "Name a text field, whose value the user can type, or give typeToConfirm a fixed string.",
  },
  typeToConfirmInputFieldType: {
    id: "action-form-preview/type-to-confirm-input-field-type",
    summary: "actionForm typeToConfirm.inputField names a text field of the form.",
    fix: "Name an existing text field of the form, or drop inputField to get the built-in input.",
  },
  typeToConfirmInputFieldSame: {
    id: "action-form-preview/type-to-confirm-input-field-same",
    summary: "actionForm typeToConfirm.inputField differs from typeToConfirm.field.",
    fix: "Name a second text field as inputField, or drop inputField to get the built-in input.",
  },
  typeToConfirmInputFieldNotTypeable: {
    id: "action-form-preview/type-to-confirm-input-field-not-typeable",
    summary:
      "actionForm typeToConfirm.inputField is shown as an editable field in the layout (not readOnly, not visible: false).",
    fix: "Add the field to a layout section without readOnly: true or visible: false, or drop inputField.",
  },
  typeToConfirmFieldUnknown: {
    id: "action-form-preview/type-to-confirm-field-unknown",
    summary: "actionForm typeToConfirm.field names a field of the form.",
    fix: "Name an existing field of the form.",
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
  bannerActionWithoutField: {
    id: "action-form-preview/banner-action-without-field",
    summary: "preview.bannerAction needs preview.bannerField.",
    fix: "Set bannerField to the result field that carries the banner text, or drop bannerAction.",
  },
  empty: {
    id: "action-form-preview/empty",
    summary: "A preview shows facts or a list.",
    fix: "Add facts or list, or remove preview.",
  },
} as const satisfies BootRuleTable;
