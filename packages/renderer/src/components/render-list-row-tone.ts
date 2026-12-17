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

/** Mutes a row whose `field` holds `true`. */
export function rowMutedFromField(field: string | undefined): DataTableProps["rowMuted"] {
  return field === undefined ? undefined : (row) => row.values[field] === true;
}

/** Strikes a row a reload would drop; grey alone is easy to miss on a phone card. */
export function rowStruckFromDropped(
  droppedIds: ReadonlySet<string> | undefined,
): DataTableProps["rowStruck"] {
  if (droppedIds === undefined || droppedIds.size === 0) return undefined;
  return (row) => droppedIds.has(row.id);
}
