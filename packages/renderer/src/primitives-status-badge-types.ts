import type { DataTableCellEditor } from "./data-table-view-types.ts";
import type { StatusBadgeOptionTone } from "./status-tone.ts";

/** Status pill. `value` is the raw column value — tone-mapping is the app's job. */
export type StatusBadgeProps = {
  readonly value: string;
  readonly tone?: StatusBadgeOptionTone;
  readonly testId?: string;
  /** Turns the badge into the picker of this value; platforms without one show the badge. */
  readonly editor?: DataTableCellEditor;
};
