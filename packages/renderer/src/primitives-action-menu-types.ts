import type { IconKey } from "@cosmicdrift/kumiko-framework/ui-types";

/** One item in an `ActionOverflowMenu` (header/row actions beyond the
 *  primary one collapse into this menu instead of a wall of buttons). */
export type ActionMenuItemSpec = {
  readonly id: string;
  readonly label: string;
  /** Icon name, resolved by the implementation (same names as row actions). */
  readonly icon?: IconKey;
  readonly disabled?: boolean;
  /** Already translated; shown under the label while the item is disabled, so the user learns why it is unavailable. */
  readonly disabledReason?: string;
  readonly variant?: "default" | "danger";
  readonly testId?: string;
  readonly onSelect: () => void;
};
