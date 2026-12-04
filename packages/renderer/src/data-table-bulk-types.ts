import type { IconKey } from "@cosmicdrift/kumiko-types/nav-icon";
import type { ListRowViewModel } from "./headless/index.ts";

export type BulkRowOutcome =
  | { readonly kind: "succeeded" }
  | { readonly kind: "failed"; readonly message: string };

type DataTableBulkActionBase = {
  readonly id: string;
  /** Translated label of the underlying row action or form action. */
  readonly label: string;
  readonly style?: "primary" | "secondary" | "danger";
  readonly icon?: IconKey;
  /** Present: one confirm dialog for the whole selection, with this text for `count` rows. */
  readonly confirmText?: (count: number) => string;
  readonly confirmLabel?: string;
  /** Heading of the confirm dialog; defaults to `label`. */
  readonly confirmTitle?: string;
  /** The text the user has to type into the confirm dialog before it can be confirmed. */
  readonly typeToConfirm?: string;
};

export type DataTableBulkWriteAction = DataTableBulkActionBase & {
  /** False: the row action's `visible` hides it for this row. The bar shows an action only when it applies to a selected row. */
  readonly appliesTo: (row: ListRowViewModel) => boolean;
  /** Exactly one server write for one row. Never throws for a rejected write. */
  readonly writeRow: (row: ListRowViewModel) => Promise<BulkRowOutcome>;
};

export type DataTableBulkFormAction = DataTableBulkActionBase & {
  /** Absent: applies to every row. Rows it rejects are not handed to the form. */
  readonly appliesTo?: (row: ListRowViewModel) => boolean;
  /** Hands the whole selection to one form instead of running writes in the table. A returned promise that rejects shows its message as a toast (a download action does its query here). */
  readonly openForm: (rows: readonly ListRowViewModel[]) => void | Promise<void>;
};

export type DataTableBulkAction = DataTableBulkWriteAction | DataTableBulkFormAction;

export function bulkActionAppliesTo(action: DataTableBulkAction, row: ListRowViewModel): boolean {
  return action.appliesTo === undefined || action.appliesTo(row);
}

export function isBulkFormAction(action: DataTableBulkAction): action is DataTableBulkFormAction {
  return "openForm" in action;
}

export type DataTableBulk = {
  readonly actions: readonly DataTableBulkAction[];
  /** Reloads the list once after a run. */
  readonly reload: () => Promise<void>;
};
