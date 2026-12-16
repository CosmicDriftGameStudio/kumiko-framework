import { cardColumnRoles } from "../../ui-types/card-column-roles.ts";
import { compareByCodepoint } from "../../utils/compare.ts";
import { isFieldsEditSection, normalizeEditField, sectionFieldSpecs } from "../screen-helpers.ts";
import type { ActionFormPreview, ActionFormScreenDefinition } from "../types/screen.ts";
import { ACTION_FORM_PREVIEW_RULES } from "./action-form-preview-rules.ts";
import { bootRuleError } from "./boot-rule.ts";

function isBlank(value: unknown): boolean {
  return typeof value !== "string" || value.trim() === "";
}

function validateSentFields(
  where: string,
  preview: ActionFormPreview,
  fieldNames: ReadonlySet<string>,
): void {
  for (const field of preview.fields ?? []) {
    if (fieldNames.has(field)) continue;
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.fieldUnknown, {
      message: `${where} sends field "${field}", which the form does not declare. Form fields: ${[...fieldNames].sort(compareByCodepoint).join(", ") || "(none)"}.`,
    });
  }
}

function validateSection(
  where: string,
  preview: ActionFormPreview,
  screen: ActionFormScreenDefinition,
): void {
  // skip: no placement, the panel stays below the form
  if (preview.section === undefined) return;
  const sectionIds = screen.layout.sections.flatMap((section) =>
    isFieldsEditSection(section) && section.id !== undefined ? [section.id] : [],
  );
  if (sectionIds.includes(preview.section)) return;
  throw bootRuleError(ACTION_FORM_PREVIEW_RULES.sectionUnknown, {
    message: `${where} section "${preview.section}" is no fields section id of the layout. Section ids: ${sectionIds.join(", ") || "(none)"}.`,
  });
}

function validateDisplayAndPlacement(where: string, preview: ActionFormPreview): void {
  if (preview.placement !== undefined && preview.section !== undefined) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.placementWithSection, {
      message: `${where} sets placement "${preview.placement}" and section "${preview.section}"; the panel can have only one place. Drop one.`,
    });
  }
  if (preview.display !== "list" || preview.list === undefined) return;
  const footerRows = preview.list.footer?.length ?? 0;
  const columnCount = preview.list.columns.length;
  if ((columnCount !== 2 && columnCount !== 3) || footerRows > 0) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.listDisplayColumns, {
      message: `${where} display "list" shows the list as name/value rows, so it needs two columns (name, value) or three (type, name, value) and no footer; it has ${columnCount} column(s) and ${footerRows} footer row(s).`,
    });
  }
}

function validateFacts(where: string, facts: NonNullable<ActionFormPreview["facts"]>): void {
  for (const fact of facts) {
    if (!isBlank(fact.label)) continue;
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.labelMissing, {
      message: `${where} fact "${fact.field}" needs label: the i18n key shown before the value.`,
    });
  }
}

// The renderer maps preview columns to list columns the same way (file -> text with a file display);
// the title column is whatever cardColumnRoles picks there, where both options have no effect.
function validateCardOptions(where: string, list: NonNullable<ActionFormPreview["list"]>): void {
  const mapped = list.columns.map((column) => ({
    source: column,
    field: column.field,
    type: column.type === "file" ? "text" : (column.type ?? "text"),
    ...(column.type === "file" && { fileDisplay: { kind: "file" } }),
  }));
  const title = cardColumnRoles(mapped).title?.source;
  for (const column of list.columns) {
    if (column.hideZeroOnCard === true && column.type !== "number" && column.type !== "money") {
      throw bootRuleError(ACTION_FORM_PREVIEW_RULES.hideZeroOnCardType, {
        message: `${where} list column "${column.field}" sets hideZeroOnCard but has type "${column.type ?? "text"}"; only a zero number or money amount is left out. Use type number or money, or drop hideZeroOnCard.`,
      });
    }
    if (column === title && (column.emphasize === true || column.hideZeroOnCard === true)) {
      throw bootRuleError(ACTION_FORM_PREVIEW_RULES.cardTitleOption, {
        message: `${where} list column "${column.field}" becomes the phone card title, where emphasize and hideZeroOnCard have no effect. Put the option on a later column.`,
      });
    }
  }
}

function validateSelectColumns(where: string, list: NonNullable<ActionFormPreview["list"]>): void {
  for (const column of list.columns) {
    const hasOptions = (column.options?.length ?? 0) > 0;
    if ((column.type === "select") === hasOptions) continue;
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.selectColumnOptions, {
      message: `${where} list column "${column.field}" has type "${column.type ?? "text"}" and ${hasOptions ? "sets" : "no"} options; options belong to a select column and a select column needs at least one.`,
    });
  }
}

function validateList(where: string, list: NonNullable<ActionFormPreview["list"]>): void {
  if (isBlank(list.field) || list.columns.length === 0) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.listFieldMissing, {
      message: `${where} list needs field (the array in the query result) and at least one column.`,
    });
  }
  for (const column of list.columns) {
    if (!isBlank(column.label)) continue;
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.labelMissing, {
      message: `${where} list column "${column.field}" needs label: the i18n key of its header.`,
    });
  }
  validateSelectColumns(where, list);
  validateCardOptions(where, list);
  if (typeof list.emptyText === "string" && isBlank(list.emptyText)) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.emptyTextBlank, {
      message: `${where} list emptyText is an empty or whitespace-only string; use an i18n key or text, or false to hide the empty list.`,
    });
  }
  const columnFields = new Set(list.columns.map((column) => column.field));
  const firstColumnField = list.columns[0]?.field;
  for (const row of list.footer ?? []) {
    if (isBlank(row.label)) {
      throw bootRuleError(ACTION_FORM_PREVIEW_RULES.labelMissing, {
        message: `${where} list footer row needs label: the i18n key shown in the first column.`,
      });
    }
    for (const columnField of Object.keys(row.cells)) {
      if (columnField === firstColumnField) {
        throw bootRuleError(ACTION_FORM_PREVIEW_RULES.footerColumnUnknown, {
          message: `${where} list footer row "${row.label}" has a cell for "${columnField}", the first column, which holds the footer label. Put the value under a later column.`,
        });
      }
      if (columnFields.has(columnField)) continue;
      throw bootRuleError(ACTION_FORM_PREVIEW_RULES.footerColumnUnknown, {
        message: `${where} list footer row "${row.label}" has a cell for "${columnField}", which is no list column. Columns: ${[...columnFields].join(", ")}.`,
      });
    }
  }
}

function validateTypeToConfirm(
  featureName: string,
  screenId: string,
  screen: ActionFormScreenDefinition,
  fieldNames: ReadonlySet<string>,
): void {
  const { typeToConfirm } = screen;
  // skip: no confirmation text declared
  if (typeToConfirm === undefined) return;
  const where = `[Feature ${featureName}] Screen "${screenId}" (actionForm) typeToConfirm`;
  if (typeof typeToConfirm === "string") {
    if (!isBlank(typeToConfirm)) return;
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.typeToConfirmBlank, {
      message: `${where} is an empty or whitespace-only string, which nobody could type. Give the text to type, or { field }.`,
    });
  }
  if (!fieldNames.has(typeToConfirm.field)) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.typeToConfirmFieldUnknown, {
      message: `${where} names field "${typeToConfirm.field}", which the form does not declare. Form fields: ${[...fieldNames].sort(compareByCodepoint).join(", ") || "(none)"}.`,
    });
  }
  const fieldType = screen.fields[typeToConfirm.field]?.type;
  if (fieldType !== "text") {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.typeToConfirmFieldType, {
      message: `${where} names field "${typeToConfirm.field}" of type "${fieldType}"; only a text field has a value the user can type. Use a text field or a fixed string.`,
    });
  }
  const { inputField } = typeToConfirm;
  if (inputField === undefined) return;
  const inputType = screen.fields[inputField]?.type;
  if (inputType !== "text") {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.typeToConfirmInputFieldType, {
      message: `${where} inputField "${inputField}" ${inputType === undefined ? "is not a field of the form" : `has type "${inputType}"`}; it must be a text field the user types into. Form fields: ${[...fieldNames].sort(compareByCodepoint).join(", ") || "(none)"}.`,
    });
  }
  // Expected and typed value would come from one form value, so the gate opens without any typing.
  if (inputField === typeToConfirm.field) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.typeToConfirmInputFieldSame, {
      message: `${where} uses "${inputField}" as field and as inputField, so the confirmation is satisfied by the field's own value. Name a second text field as inputField, or drop inputField for the built-in input.`,
    });
  }
  if (!isTypeableInLayout(screen, inputField)) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.typeToConfirmInputFieldNotTypeable, {
      message: `${where} inputField "${inputField}" is not shown as an editable field in the layout (missing, readOnly: true or visible: false), so the user could not type the confirmation and the submit would stay locked. Add it to a layout section, or drop inputField for the built-in input.`,
    });
  }
}

function isTypeableInLayout(screen: ActionFormScreenDefinition, fieldName: string): boolean {
  for (const section of screen.layout.sections) {
    if (!isFieldsEditSection(section)) continue;
    for (const spec of sectionFieldSpecs(section)) {
      const normalized = normalizeEditField(spec);
      if (normalized.field !== fieldName) continue;
      return normalized.readOnly !== true && normalized.visible !== false;
    }
  }
  return false;
}

export function validateActionFormPreview(
  featureName: string,
  screenId: string,
  screen: ActionFormScreenDefinition,
  fieldNames: ReadonlySet<string>,
): void {
  validateTypeToConfirm(featureName, screenId, screen, fieldNames);
  const { preview } = screen;
  // skip: no preview declared
  if (preview === undefined) return;
  const where = `[Feature ${featureName}] Screen "${screenId}" (actionForm) preview`;
  validateSentFields(where, preview, fieldNames);
  validateDisplayAndPlacement(where, preview);
  validateSection(where, preview, screen);
  const facts = preview.facts ?? [];
  if (
    preview.submitDisabledReasonField !== undefined &&
    preview.submitDisabledField === undefined
  ) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.reasonWithoutGate, {
      message: `${where} sets submitDisabledReasonField without submitDisabledField, so the reason would never show. Add submitDisabledField.`,
    });
  }
  if (preview.bannerAction !== undefined && preview.bannerField === undefined) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.bannerActionWithoutField, {
      message: `${where} sets bannerAction without bannerField, so the link would never show. Add bannerField or drop bannerAction.`,
    });
  }
  if (facts.length === 0 && preview.list === undefined && preview.bannerField === undefined) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.empty, {
      message: `${where} has neither facts nor list, so the panel would stay empty. Add facts: [{ field, label }] or list: { field, columns }.`,
    });
  }
  if (
    typeof preview.lockedWhileIncomplete === "object" &&
    isBlank(preview.lockedWhileIncomplete.reasonI18nKey)
  ) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.lockedReasonBlank, {
      message: `${where} lockedWhileIncomplete needs reasonI18nKey: the sentence shown while the submit is locked.`,
    });
  }
  validateFacts(where, facts);
  if (preview.list !== undefined) validateList(where, preview.list);
}
