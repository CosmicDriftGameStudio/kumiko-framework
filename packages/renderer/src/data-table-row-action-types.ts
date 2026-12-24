import type { IconKey, RowActionDisplay } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ListRowViewModel } from "./headless/index.ts";

// Resolved row action (KumikoScreen builds it from
// EntityListScreenDefinition.rowActions): labels are already translated and the handler QN is
// resolved to an onTrigger function that knows the dispatcher. DataTable can
// render it without additional i18n or dispatcher knowledge.
export type DataTableRowAction = {
  /** Stable ID for aria-labels and data-testids. */
  readonly id: string;
  /** Translated Label. */
  readonly label: string;
  /** Visual style — "danger" renders the red variant in the default
   *  primitive. Whether it also forces a confirm dialog is governed by
   *  `confirmRequired` (falls back to `style === "danger"` when unset). */
  readonly style?: "primary" | "secondary" | "danger";
  /** Translated confirmation prompt (dialog description). When set, a modal
   *  opens before execution. For style=danger without an explicit confirm,
   *  the renderer should show a generic default. A function gets the clicked row. */
  readonly confirm?: string | ((row: ListRowViewModel) => string);
  /** Translated confirm-button label in the dialog. Defaults to `label`
   *  (the action label is reused). */
  readonly confirmLabel?: string;
  /** Translated heading of the confirm dialog, or a function of the row for per-row params. Defaults to `label`. */
  readonly confirmTitle?: string | ((row: ListRowViewModel) => string);
  /** Overrides the default "danger implies a confirm dialog" rule. Schema-driven
   *  navigate/drawer actions set it to false: the colour marks the action as
   *  destructive, but the target form is the confirmation. */
  readonly confirmRequired?: boolean;
  /** Called with the clicked row's `ListRowViewModel`. May be async, allowing
   *  the renderer to show a loading state on the button while the promise resolves. */
  /** Opens a form over the page instead of doing its work at once. */
  readonly opensDrawer?: boolean;
  readonly onTrigger: (row: ListRowViewModel) => Promise<void> | void;
  /** Per-row visibility (e.g. show "Start" only when `status==="scheduled"`). */
  readonly isVisible?: (row: ListRowViewModel) => boolean;
  readonly isDisabled?: (row: ListRowViewModel) => boolean;
  /** Translated sentence shown (tooltip and screen-reader hint) while `isDisabled` holds for the row. */
  readonly disabledReason?: string | ((row: ListRowViewModel) => string);
  /** The text the user has to type into the confirm dialog for this row before it can be confirmed. */
  readonly typeToConfirm?: (row: ListRowViewModel) => string;
  /** Inline buttons only: true draws the button pressed (`aria-pressed`) and keeps its colour when also disabled. */
  readonly isActive?: (row: ListRowViewModel) => boolean;
  /** Fill of a pressed button: "danger" is solid destructive, unset an accent tint. */
  readonly activeStyle?: "danger";
  /** This action is what a click on the row does. With `onRowClick` the table
   *  (except `"inline"` mode or editable cells) and the card layout drop it
   *  from the row menu, since the row itself is already the click target. */
  readonly rowClick?: boolean;
  /** `false`: never in the row menu or action column; the row click still runs it. Ignored with editable cells. `true` keeps the `rowClick` action in the menu of a clickable row. */
  readonly inMenu?: boolean;
  /** Resolved icon (author or id-derived default); drives the icon-left render and the icon-only collapse. */
  readonly icon?: IconKey;
  /** Author-chosen inline form (`RowAction.display`). Set: the action stays
   *  inline even in the adaptive layout and is exempt from the automatic
   *  icon-only collapse. */
  readonly display?: RowActionDisplay;
};
