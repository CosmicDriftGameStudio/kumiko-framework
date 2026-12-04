import type { ListColumnViewModel } from "../../../headless/index.ts";

function badgeCellProps(col: ListColumnViewModel) {
  return {
    ...(col.badgeToneField !== undefined && { badgeToneField: col.badgeToneField }),
    ...(col.badgeDot !== undefined && { badgeDot: col.badgeDot }),
    ...(col.badgeDetailField !== undefined && { badgeDetailField: col.badgeDetailField }),
    ...(col.iconField !== undefined && { iconField: col.iconField }),
    ...(col.iconToneField !== undefined && { iconToneField: col.iconToneField }),
    ...(col.pillField !== undefined && { pillField: col.pillField }),
    ...(col.pillToneField !== undefined && { pillToneField: col.pillToneField }),
  };
}

/** Optional presentation props every DataTableCell gets from its column. */
export function columnCellPresentationProps(col: ListColumnViewModel) {
  return {
    ...(col.optionLabels !== undefined && { optionLabels: col.optionLabels }),
    ...(col.optionTones !== undefined && { optionTones: col.optionTones }),
    ...(col.grouping !== undefined && { grouping: col.grouping }),
    ...(col.hint !== undefined && { hint: col.hint }),
    ...(col.display !== undefined && { display: col.display }),
    ...badgeCellProps(col),
    ...(col.emptyPlaceholder !== undefined && { emptyPlaceholder: col.emptyPlaceholder }),
    ...(col.dateOnlyAfterDays !== undefined && { dateOnlyAfterDays: col.dateOnlyAfterDays }),
  };
}
