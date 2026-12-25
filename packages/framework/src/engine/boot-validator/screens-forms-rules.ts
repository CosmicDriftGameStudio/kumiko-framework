import type { BootRuleTable } from "./boot-rule.ts";

export const FORM_FIELD_RULES = {
  undoWithoutSuccessMessage: {
    id: "form/undo-without-success-message",
    summary:
      "An actionForm with undo declares successMessage, the toast that carries the undo button.",
    fix: "Set successMessage or remove undo.",
  },
  groupedWithoutOptionsQuery: {
    id: "form/grouped-without-options-query",
    summary: 'A multiSelect field with display "grouped" takes its rows from optionsQuery.',
    fix: "Set optionsQuery on an actionForm or configEdit field, or use another display.",
  },
  embeddedListUnknownSubField: {
    id: "form/embedded-list-unknown-sub-field",
    summary: "embeddedList cell options name sub-fields of the embedded schema.",
    fix: "Name an existing sub-field.",
  },
  embeddedListCardHiddenEditable: {
    id: "form/embedded-list-card-hidden-editable",
    summary: "embeddedList.cardHiddenCells lists only read-only cells.",
    fix: "Add the cell to readOnlyCells or remove it from cardHiddenCells.",
  },
  embeddedListOnNonListField: {
    id: "form/embedded-list-on-non-list-field",
    summary: "embeddedList is set only on an embedded list field.",
    fix: "Remove embeddedList or point it at an embedded list field.",
  },
  quickChoicesInvalid: {
    id: "form/quick-choices-invalid",
    summary:
      "quickChoices targets a date field without fillAction and lists distinct whole-day offsets with a label.",
    fix: "Use a date field, drop fillAction, and give every choice a label and its own addDays.",
  },
  textChipsInvalid: {
    id: "form/text-chips-invalid",
    summary:
      "textChips targets a multi-line, non-sensitive text field and lists a label and a text per chip.",
    fix: "Use a longText or multiline text field without editor, and give every chip a label and a text.",
  },
  prefillTodayNeedsDate: {
    id: "form/prefill-today-needs-date",
    summary: 'The "today" prefill is set only on a date field.',
    fix: "Use a date field or a different prefill.",
  },
  prefillCurrentUserFieldType: {
    id: "form/prefill-current-user-field-type",
    summary: "A currentUser prefill matches the field type.",
    fix: "Use a text field (or text/reference for id) or a different prefill property.",
  },
  affixUnknownField: {
    id: "form/affix-unknown-field",
    summary: "A { field } prefix or suffix names another field of the same form.",
    fix: "Name a field of the same form.",
  },
  fillOnChange: {
    id: "form/fill-on-change",
    summary: "fillOnChange reads fields of the same form and fills its text fields.",
    fix: "Name fields of the same form in params and fields; fill only text or longText fields.",
  },
  mailtoFields: {
    id: "form/mailto-fields",
    summary:
      "mailto names text fields of the form for to, subject and body, and layout fields in confirmFields, without footerActions.",
    fix: "Name fields of the same form, and drop footerActions from a mailto form.",
  },
  fillActionUnknownField: {
    id: "form/fill-action-unknown-field",
    summary: "fillAction.params and fillAction.visible read fields of the same form.",
    fix: "Name fields of the same form in pick, map and visible.",
  },
  fillActionFieldType: {
    id: "form/fill-action-field-type",
    summary: "fillAction targets a text, number, decimal, bigInt or date field.",
    fix: "Remove fillAction or use a fitting field type.",
  },
  fillActionSensitiveField: {
    id: "form/fill-action-sensitive-field",
    summary: "fillAction does not target a sensitive, writeOnly or password field.",
    fix: "Remove fillAction.",
  },
  optionDescriptionsFieldType: {
    id: "form/option-descriptions-field-type",
    summary: 'optionDescriptions sits on a multiSelect field with display: "checkboxes".',
    fix: 'Remove optionDescriptions, or use a multiSelect field with display: "checkboxes".',
  },
  optionDescriptionsUnknownOption: {
    id: "form/option-descriptions-unknown-option",
    summary: "Every optionDescriptions key is one of the field's options.",
    fix: "Use an option value of the field as the key.",
  },
  fieldDescriptionUnknownField: {
    id: "form/field-description-unknown-field",
    summary: "actionForm fieldDescriptions keys name fields of the form.",
    fix: "Name a field of the form or remove the entry.",
  },
  fieldTextByFieldInvalid: {
    id: "form/field-text-by-field-invalid",
    summary:
      "A byField text ref has a non-empty otherwise and non-empty key texts, and each key is an option of a select byField.",
    fix: "Fix the misspelled key, or fill the empty otherwise or keys text.",
  },
  fieldTextParamUnknownField: {
    id: "form/field-text-param-unknown-field",
    summary:
      "actionForm fieldLabels and fieldDescriptions params and byField name fields of the form.",
    fix: "Point each param or byField at a field of the form or use the plain i18n key.",
  },
  linkPrefillUnknownField: {
    id: "form/link-prefill-unknown-field",
    summary: "actionForm linkPrefillFields names fields of the form.",
    fix: "Name a field of the form or remove the entry.",
  },
  fieldBadgeUnknownField: {
    id: "form/field-badge-unknown-field",
    summary: "actionForm fieldBadges keys name fields of the form.",
    fix: "Name a field of the form or remove the entry.",
  },
  labelEntityUnknown: {
    id: "form/label-entity-unknown",
    summary: "actionForm labelEntity names an entity of the same feature.",
    fix: "Name an entity the feature registers or remove labelEntity.",
  },
  editorFieldType: {
    id: "form/editor-field-type",
    summary: "The editor option targets a longText field without fillAction or valueChips.",
    fix: "Remove editor, or use a longText field and drop fillAction and valueChips.",
  },
  aiAssistContextFieldUnknown: {
    id: "form/ai-assist-context-field-unknown",
    summary: "aiAssist.contextFields names fields of the same form.",
    fix: "Name other fields of the same form or remove the entry.",
  },
  aiAssistFieldType: {
    id: "form/ai-assist-field-type",
    summary: "aiAssist targets a text or longText field.",
    fix: "Remove aiAssist or use a text or longText field.",
  },
  aiAssistSensitiveField: {
    id: "form/ai-assist-sensitive-field",
    summary: "aiAssist does not target a sensitive, writeOnly or password field.",
    fix: "Remove aiAssist; the field text would be sent to the AI.",
  },
  aiAssistChipInvalid: {
    id: "form/ai-assist-chip-invalid",
    summary: "An aiAssist chip has a label and at least one param.",
    fix: 'Set a non-empty label and params such as { style: "short" }.',
  },
  aiAssistResultFieldEmpty: {
    id: "form/ai-assist-result-field-empty",
    summary: "aiAssist names a non-empty resultField.",
    fix: "Set resultField to the key of the query result that holds the text.",
  },
  aiAssistPromptParamEmpty: {
    id: "form/ai-assist-prompt-param-empty",
    summary: "aiAssist.prompt names a non-empty param.",
    fix: "Set prompt.param to the query payload key that receives the typed instruction.",
  },
  aiAssistEmpty: {
    id: "form/ai-assist-empty",
    summary: "aiAssist declares at least one chip or a prompt.",
    fix: "Add chips or prompt, or remove aiAssist.",
  },
  emptyLabelFieldType: {
    id: "form/empty-label-field-type",
    summary: "emptyLabel targets a select or reference field.",
    fix: "Remove emptyLabel or use a select or reference field.",
  },
  valueChipsFieldType: {
    id: "form/value-chips-field-type",
    summary: "valueChips targets a number, decimal, bigInt or money field.",
    fix: "Remove valueChips or use a numeric or money field.",
  },
  valueChipsUnknownField: {
    id: "form/value-chips-unknown-field",
    summary: "valueChips.from names a field of the same form.",
    fix: "Name a field of the same form (hidden and submit: false is fine) that holds the numbers.",
  },
  requiredFieldWithoutWidget: {
    id: "form/required-field-without-widget",
    summary: "A required entityEdit field has a widget to fill it.",
    fix: "Set required: false, move the field to a custom-component section, or drop the required constraint.",
  },
  handlerEmpty: {
    id: "form/handler-empty",
    summary: "An inline form's handler is a non-empty string.",
    fix: "Set handler to a non-empty handler name.",
  },
  fieldsEmpty: {
    id: "form/fields-empty",
    summary: "An inline form declares at least one field.",
    fix: "Declare at least one field.",
  },
  fieldTypeMissing: {
    id: "form/field-type-missing",
    summary: "Every inline form field declares a type.",
    fix: 'Declare a type such as "text", "number" or "select".',
  },
  optionsQueryPayloadSelfReference: {
    id: "form/options-query-payload-self-reference",
    summary: "optionsQueryPayload does not reference its own field.",
    fix: "Reference a different field of the form.",
  },
  optionsQueryPayloadUnknownField: {
    id: "form/options-query-payload-unknown-field",
    summary: "optionsQueryPayload references fields of the same form.",
    fix: "Reference another field of the same form.",
  },
  configSecretAlsoConfigKey: {
    id: "form/config-secret-also-config-key",
    summary: "A configEdit field is mapped in configKeys or secretKeys, not both.",
    fix: "Keep one of the mappings.",
  },
  configSecretScope: {
    id: "form/config-secret-scope",
    summary: "Secret-mapped configEdit fields are on a tenant- or system-scope screen.",
    fix: 'Use scope "tenant" or "system", or drop the secret mapping.',
  },
  configSecretFieldType: {
    id: "form/config-secret-field-type",
    summary: "A secret-mapped configEdit field is a writeOnly text field.",
    fix: "Make the field a writeOnly text field.",
  },
  configSecretUndeclared: {
    id: "form/config-secret-undeclared",
    summary: "A secret-mapped configEdit field names a secret declared via r.secret().",
    fix: "Declare the secret with r.secret() or fix the secret name.",
  },
  writeOnlyField: {
    id: "form/write-only-field",
    summary: "Inline form fields do not declare writeOnly.",
    fix: 'Remove writeOnly; use format: "password" for a masked input.',
  },
  selectConditionalOptions: {
    id: "form/select-conditional-options",
    summary: "Inline form select fields do not declare conditionalOptions.",
    fix: "Remove conditionalOptions from the field.",
  },
  selectOptionsQueryEmpty: {
    id: "form/select-options-query-empty",
    summary: "A select or multiSelect field's optionsQuery is non-empty when set.",
    fix: "Set it to a query name or remove it.",
  },
  selectOptionsAndQuery: {
    id: "form/select-options-and-query",
    summary: "A select or multiSelect field declares static options or optionsQuery, not both.",
    fix: "Pick one of options and optionsQuery.",
  },
  selectQueryAndAvailability: {
    id: "form/select-query-and-availability",
    summary: "optionsAvailabilityQuery is not combined with optionsQuery.",
    fix: "Remove optionsAvailabilityQuery or use static options.",
  },
  optionsAvailabilityQueryEmpty: {
    id: "form/options-availability-query-empty",
    summary: "optionsAvailabilityQuery is non-empty when set.",
    fix: "Set it to a query name or remove it.",
  },
  optionsQueryPayloadWithoutQuery: {
    id: "form/options-query-payload-without-query",
    summary: "optionsQueryPayload is set only together with optionsQuery.",
    fix: "Set optionsQuery or remove optionsQueryPayload.",
  },
  moneyCurrencyMissing: {
    id: "form/money-currency-missing",
    summary: "An inline form money field declares its currency source.",
    fix: 'Declare currency: { kind: "literal", code } or { kind: "tenant" }.',
  },
  moneyCurrencyNotObject: {
    id: "form/money-currency-not-object",
    summary: "A money field's currency is an object.",
    fix: 'Declare currency: { kind: "literal", code } or { kind: "tenant" }.',
  },
  moneyCurrencyLiteralCode: {
    id: "form/money-currency-literal-code",
    summary: "A literal money currency has a non-empty string code.",
    fix: 'Pass the ISO code, for example { kind: "literal", code: "EUR" }.',
  },
  moneyCurrencyUnknownKind: {
    id: "form/money-currency-unknown-kind",
    summary: 'A money field\'s currency kind is "literal" or "tenant".',
    fix: 'Declare currency: { kind: "literal", code } or { kind: "tenant" }.',
  },
} as const satisfies BootRuleTable;
