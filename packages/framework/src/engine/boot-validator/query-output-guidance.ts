import type {
  ListPhoneRow,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import { normalizeListColumn } from "../screen-helpers.ts";

export type GuidanceFieldRef = { readonly option: string; readonly field: string };

function definedRefs(
  candidates: readonly { readonly option: string; readonly field: string | undefined }[],
): GuidanceFieldRef[] {
  return candidates.flatMap(({ option, field }) =>
    field === undefined ? [] : [{ option, field }],
  );
}

export function detailGuidanceFieldRefs(
  screen: ProjectionDetailScreenDefinition,
): readonly GuidanceFieldRef[] {
  return definedRefs([
    { option: "breadcrumb.field", field: screen.breadcrumb?.field },
    { option: "summary.field", field: screen.summary?.field },
    { option: "summary.toneField", field: screen.summary?.toneField },
    { option: "summary.narrowField", field: screen.summary?.narrowField },
    { option: "banner.field", field: screen.banner?.field },
    { option: "steps.field", field: screen.steps?.field },
    { option: "steps.subtitleField", field: screen.steps?.subtitleField },
    { option: "progress.field", field: screen.progress?.field },
    { option: "mobileSummary", field: screen.mobileSummary },
    { option: "nextStep.field", field: screen.nextStep?.field },
    { option: "nextStep.dueField", field: screen.nextStep?.dueField },
    { option: "nextStep.noteField", field: screen.nextStep?.noteField },
    { option: "nextStep.contact.phoneField", field: screen.nextStep?.contact?.phoneField },
    ...(screen.nextStep?.contact?.fields ?? []).map((field) => ({
      option: "nextStep.contact.fields",
      field,
    })),
    ...(screen.metrics ?? []).flatMap((metric) => [
      { option: "metrics.toneField", field: metric.toneField },
      { option: "metrics.subField", field: metric.subField },
      { option: "metrics.labelField", field: metric.labelField },
    ]),
  ]);
}

export function phoneRowFieldRefs(phoneRow: ListPhoneRow | undefined): GuidanceFieldRef[] {
  return definedRefs([
    { option: "phoneRow.summaryField", field: phoneRow?.summaryField },
    { option: "phoneRow.pageStatusField", field: phoneRow?.pageStatusField },
    { option: "phoneRow.countField", field: phoneRow?.countField },
    { option: "phoneRow.countLabelField", field: phoneRow?.countLabelField },
    { option: "phoneRow.link.titleField", field: phoneRow?.link?.titleField },
    { option: "phoneRow.link.detailField", field: phoneRow?.link?.detailField },
    { option: "phoneRow.link.entityIdField", field: phoneRow?.link?.entityIdField },
  ]);
}

export function listGuidanceFieldRefs(
  screen: Pick<ProjectionListScreenDefinition, "columns" | "rowToneField"> & {
    // Structural: dashboard list panels and projection lists name the same two row fields.
    readonly rowLink?: { readonly screenField?: string; readonly paramsField?: string };
    readonly phoneRow?: ListPhoneRow | undefined;
  },
): readonly GuidanceFieldRef[] {
  const refs = definedRefs([
    { option: "rowToneField", field: screen.rowToneField },
    { option: "rowLink.screenField", field: screen.rowLink?.screenField },
    { option: "rowLink.paramsField", field: screen.rowLink?.paramsField },
    ...screen.columns.flatMap((col) => {
      const column = normalizeListColumn(col);
      const hint = column.hint;
      return [
        { option: "linkParamsField", field: column.linkParamsField },
        { option: "pillField", field: column.pillField },
        { option: "pillToneField", field: column.pillToneField },
        { option: "badgeDetailField", field: column.badgeDetailField },
        { option: "iconField", field: column.iconField },
        { option: "iconToneField", field: column.iconToneField },
        { option: "hint.detailField", field: hint?.detailField },
        { option: "hint.narrowDetailField", field: hint?.narrowDetailField },
        { option: "hint.narrowField", field: hint?.narrowField },
        { option: "hint.toneField", field: hint?.toneField },
        { option: "hint.reasonField", field: hint?.reasonField },
        { option: "hint.reasonOpenField", field: hint?.reasonOpenField },
        { option: "hint.reasonTitleField", field: hint?.reasonTitleField },
      ];
    }),
  ]);
  return [...refs, ...phoneRowFieldRefs(screen.phoneRow)];
}
