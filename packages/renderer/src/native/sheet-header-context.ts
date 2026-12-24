import { createContext } from "react";

export type SheetMainAction = {
  readonly label: string;
  readonly disabled: boolean;
  readonly loading: boolean;
  /** The form chose the text itself (`submitLabel`): a short one is shown instead of the check mark. */
  readonly ownLabel?: boolean;
  /** The action is destructive (a danger submit): drawn red in the bar. */
  readonly destructive?: boolean;
  readonly onPress: () => void;
};

export type SheetHeaderStore = {
  /** The main action of the form in the sheet, or null once it is gone. */
  readonly set: (action: SheetMainAction | null) => void;
  /** The form holds unsaved edits: closing the sheet asks first. Only a system sheet has it. */
  readonly setDirty?: (dirty: boolean) => void;
};

/** Set by a stack entry shown as a sheet: a form in it puts its main action into the header. */
export const SheetHeaderContext = createContext<SheetHeaderStore | undefined>(undefined);
