import { normalizeListColumn } from "../screen-helpers.ts";
import type { ProjectionDetailScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { PROJECTION_DETAIL_RULES } from "./screens-kind-projection-detail-rules.ts";

type DetailSection = ProjectionDetailScreenDefinition["layout"]["sections"][number];

function rejectOption(where: string, label: string, problem: string): never {
  throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
    message: `${where} section "${label}" ${problem}`,
  });
}

// photoGrid, textBlocks and history replace the table; each needs the fields it reads and nothing of the other.
function validateRelatedListRowDisplay(
  where: string,
  label: string,
  section: Extract<DetailSection, { kind: "relatedList" }>,
): void {
  const { photoGrid, display, valueField, titleField, metaField, showHeader } = section;
  const { iconByValue, textFieldByValue } = section;
  if (display !== "history" && (iconByValue !== undefined || textFieldByValue !== undefined)) {
    rejectOption(
      where,
      label,
      'sets iconByValue or textFieldByValue without display "history" — nothing reads them.',
    );
  }
  if (showHeader === false && (photoGrid !== undefined || (display ?? "table") !== "table")) {
    rejectOption(
      where,
      label,
      'sets showHeader: false together with photoGrid or a display other than "table" — they draw no table header.',
    );
  }
  if (photoGrid !== undefined) {
    const hasFile = photoGrid.imageField !== undefined;
    const hasUrl = photoGrid.imageUrlField !== undefined;
    if (hasFile === hasUrl) {
      rejectOption(
        where,
        label,
        "sets photoGrid without exactly one of imageField and imageUrlField.",
      );
    }
  }
  if (display === "history") {
    if (!titleField?.trim() || !valueField?.trim()) {
      rejectOption(where, label, 'sets display "history" without titleField and valueField.');
    }
    if (photoGrid !== undefined) {
      rejectOption(
        where,
        label,
        'sets display "history" together with photoGrid — both replace the table.',
      );
    }
    return;
  }
  if (display === "textBlocks") {
    if (valueField === undefined || valueField.trim().length === 0) {
      rejectOption(where, label, 'sets display "textBlocks" without valueField.');
    }
    if (photoGrid !== undefined) {
      rejectOption(
        where,
        label,
        'sets display "textBlocks" together with photoGrid — both replace the table.',
      );
    }
    return;
  }
  if (valueField !== undefined || titleField !== undefined || metaField !== undefined) {
    rejectOption(
      where,
      label,
      'sets titleField, metaField or valueField without display "textBlocks" — nothing reads them.',
    );
  }
}

export function validateRelatedListSectionOptions(
  where: string,
  label: string,
  section: DetailSection,
): void {
  if (section.kind !== "relatedList") return;
  validateRelatedListRowDisplay(where, label, section);
  if (section.headerProgress !== undefined && section.headerProgress.field.trim().length === 0) {
    rejectOption(where, label, "sets headerProgress with an empty field.");
  }
  const columnFields = new Set(section.columns.map((col) => normalizeListColumn(col).field));
  const readFields: readonly (readonly [string, string | undefined])[] = [
    ["headerProgress.field", section.headerProgress?.field],
    ...(section.display === "textBlocks" || section.display === "history"
      ? ([
          ["titleField", section.titleField],
          ["metaField", section.metaField],
          ["valueField", section.valueField],
        ] as const)
      : []),
    ...Object.values(section.textFieldByValue ?? {}).map(
      (field) => ["textFieldByValue", field] as const,
    ),
  ];
  for (const [option, field] of readFields) {
    if (field === undefined || columnFields.has(field)) continue;
    rejectOption(
      where,
      label,
      `${option} "${field}" is not one of the section's columns (${[...columnFields].join(
        ", ",
      )}). Add it to columns or name another field.`,
    );
  }
}

export function validateSectionStacking(
  where: string,
  label: string,
  section: DetailSection,
  index: number,
  screenSectionStyle: "cards" | undefined,
): void {
  if (section.stackWithPrevious !== true) return;
  if (screenSectionStyle !== "cards") {
    rejectOption(where, label, 'sets stackWithPrevious without layout.sectionStyle "cards".');
  }
  if (index === 0) {
    rejectOption(
      where,
      label,
      "sets stackWithPrevious as the first section — there is no section to stack under.",
    );
  }
  if (section.showOnNarrowOnly === true) {
    rejectOption(
      where,
      label,
      "sets stackWithPrevious with showOnNarrowOnly — it never shows from lg up.",
    );
  }
}
