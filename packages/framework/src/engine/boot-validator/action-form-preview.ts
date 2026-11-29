import { isFieldsEditSection } from "../screen-helpers.ts";
import type { ActionFormPreview, ActionFormScreenDefinition } from "../types/screen.ts";
import { ACTION_FORM_PREVIEW_RULES } from "./action-form-preview-rules.ts";
import { bootRuleError } from "./boot-rule.ts";

function isBlank(value: unknown): boolean {
  return typeof value !== "string" || value === "";
}

function validateSentFields(
  where: string,
  preview: ActionFormPreview,
  fieldNames: ReadonlySet<string>,
): void {
  for (const field of preview.fields ?? []) {
    if (fieldNames.has(field)) continue;
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.fieldUnknown, {
      message: `${where} sends field "${field}", which the form does not declare. Form fields: ${[...fieldNames].sort().join(", ") || "(none)"}.`,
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

function validateFacts(where: string, facts: NonNullable<ActionFormPreview["facts"]>): void {
  for (const fact of facts) {
    if (!isBlank(fact.label)) continue;
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.labelMissing, {
      message: `${where} fact "${fact.field}" needs label: the i18n key shown before the value.`,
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

export function validateActionFormPreview(
  featureName: string,
  screenId: string,
  screen: ActionFormScreenDefinition,
  fieldNames: ReadonlySet<string>,
): void {
  const { preview } = screen;
  // skip: no preview declared
  if (preview === undefined) return;
  const where = `[Feature ${featureName}] Screen "${screenId}" (actionForm) preview`;
  validateSentFields(where, preview, fieldNames);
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
  if (facts.length === 0 && preview.list === undefined && preview.bannerField === undefined) {
    throw bootRuleError(ACTION_FORM_PREVIEW_RULES.empty, {
      message: `${where} has neither facts nor list, so the panel would stay empty. Add facts: [{ field, label }] or list: { field, columns }.`,
    });
  }
  validateFacts(where, facts);
  if (preview.list !== undefined) validateList(where, preview.list);
}
