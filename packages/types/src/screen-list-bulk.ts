import type { ActionIntent } from "./action-intent.ts";
import type { FieldCondition } from "./fields.ts";
import type { IconKey } from "./nav-icon.ts";
import type { TypeToConfirmValue } from "./screen-entity-list.ts";

export const LIST_BULK_ACTION_KEYS = [
  "id",
  "rowAction",
  "confirm",
  "typeToConfirm",
  "intent",
] as const;

export const LIST_BULK_FORM_ACTION_KEYS = [
  "id",
  "label",
  "icon",
  "intent",
  "screen",
  "idsField",
  "visible",
] as const;

/** Most rows one selection can hold; the loaded page caps it further. */
export const MAX_BULK_SELECTION = 100;

/** Runs a writeHandler row action once per checkbox-selected row. One `/api/write` per row, so access, validation and audit stay per row. */
export type ListBulkRowAction = {
  /** Stable id, kebab-case, unique among the screen's bulk actions. */
  readonly id: string;
  /** Id of a writeHandler entry in the same screen's `rowActions`; it supplies handler, payload, label, style and `visible`. Rows the action's `visible` hides are skipped. */
  readonly rowAction: string;
  /** i18n key of the one confirm dialog for the whole selection; gets `{count}` and `{action}`. Without it a `confirm` or `style: "danger"` on the row action still asks once with the default text. */
  readonly confirm?: string;
  /** The confirm dialog also asks to type this fixed value; confirming stays locked until the input matches exactly. Needs `confirm`. */
  readonly typeToConfirm?: TypeToConfirmValue;
  /** Kind of the action for native shells; the web ignores it. Without it `resolveActionIntent` derives it from the id. */
  readonly intent?: ActionIntent;
};

/** Opens an `actionForm` screen for the whole selection. The ids of all selected rows land as one `string[]` in `idsField`, so the form's handler runs once for all of them. */
export type ListBulkFormAction = {
  /** Stable id, kebab-case, unique among the screen's bulk actions. */
  readonly id: string;
  /** i18n key of the button label. */
  readonly label: string;
  readonly icon?: IconKey;
  /** Kind of the action for native shells; the web ignores it. Without it `resolveActionIntent` derives it from the id. */
  readonly intent?: ActionIntent;
  /** Short id (same feature) or `<feature>:screen:<id>` of an `actionForm` screen. */
  readonly screen: string;
  /** Field of that form which receives the selected row ids: a `multiSelect` with `display: "count"`. The ids travel in memory, not in the URL. The client cap `MAX_BULK_SELECTION` is no protection: the form's write handler runs once, so access and audit no longer run per row. Boot enforces that the handler schema bounds the list (`z.array(...).max(MAX_BULK_SELECTION)`, in every option of a union; a schema that is no object or union of objects is rejected); the handler must still check every id with a tenant-scoped detail, answering `failNotFound` for a foreign or unknown one. */
  readonly idsField: string;
  /** Rows the condition does not match are not handed to the form; no matching selected row hides the button. Display and preselection only, not enforcement: a caller can send any ids to the write handler, which must apply the same condition to every id and answer `failNotFound` for a non-matching row before it writes. */
  readonly visible?: FieldCondition;
};

/** Downloads one file for the whole selection: the query gets `{ ids: string[] }` (at most `MAX_BULK_SELECTION`) and returns `{ fileName: string; url: string }`, which the browser then downloads. */
export type ListBulkDownloadAction = {
  readonly kind: "download";
  /** Stable id, kebab-case, unique among the screen's bulk actions. */
  readonly id: string;
  /** i18n key of the button label. */
  readonly label: string;
  readonly icon?: IconKey;
  /** Kind of the action for native shells; the web ignores it. Without it `resolveActionIntent` derives it from the id. */
  readonly intent?: ActionIntent;
  /** Qualified name of the query; its schema bounds `ids` with `z.array(...).max(MAX_BULK_SELECTION)`. */
  readonly query: string;
};

/** An action over checkbox-selected rows: a writeHandler row action per row (`rowAction`), one form for all rows (`screen` + `idsField`) or one download for all rows (`kind: "download"`). */
export type ListBulkAction = ListBulkRowAction | ListBulkFormAction | ListBulkDownloadAction;
