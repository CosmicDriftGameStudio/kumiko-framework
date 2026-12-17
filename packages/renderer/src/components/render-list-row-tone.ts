import type { DataTableProps } from "../primitives.tsx";
import { isSelectOptionTone } from "../status-tone.ts";

/** Tints a row by the tone its `field` holds; other values leave the row untoned. */
export function rowToneFromField(field: string | undefined): DataTableProps["rowTone"] {
  if (field === undefined) return undefined;
  return (row) => {
    const tone = row.values[field];
    return isSelectOptionTone(tone) ? tone : undefined;
  };
}

/** Mutes a row whose `field` holds `true` or whose id a reload would drop. */
export function rowMutedFromField(
  field: string | undefined,
  droppedIds?: ReadonlySet<string>,
): DataTableProps["rowMuted"] {
  const hasDropped = droppedIds !== undefined && droppedIds.size > 0;
  if (field === undefined && !hasDropped) return undefined;
  return (row) =>
    (field !== undefined && row.values[field] === true) || (hasDropped && droppedIds.has(row.id));
}

/** Strikes a dropped row whose record was deleted; one that only left the list stays grey. */
export function rowStruckWhenDeleted(
  droppedIds: ReadonlySet<string> | undefined,
  deletedIds: ReadonlySet<string>,
): DataTableProps["rowStruck"] {
  if (droppedIds === undefined || droppedIds.size === 0 || deletedIds.size === 0) return undefined;
  return (row) => droppedIds.has(row.id) && deletedIds.has(row.id);
}
