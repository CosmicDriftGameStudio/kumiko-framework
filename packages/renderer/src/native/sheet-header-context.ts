import { createContext } from "react";

export type SheetMainAction = {
  readonly label: string;
  readonly disabled: boolean;
  readonly loading: boolean;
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
