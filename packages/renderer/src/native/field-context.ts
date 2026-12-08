import { createContext, type RefObject } from "react";
import type { HostInstance } from "react-native";

/** Set by NativeField: the label of the field, for the control inside it. */
export const FieldLabelContext = createContext<string | undefined>(undefined);

export type ErrorFieldRegistry = {
  readonly add: (id: string, ref: RefObject<HostInstance | null>) => void;
  readonly remove: (id: string) => void;
};

/** Set by NativeForm: fields with an error register so the form can scroll to the first one. */
export const ErrorFieldRegistryContext = createContext<ErrorFieldRegistry | undefined>(undefined);

/** "group": the control is a whole group of rows (a checkbox list), so the field draws no card around it. */
export type FieldShape = "line" | "area" | "choice" | "switch" | "group";

/** Set around a row group's own toggle ("Select all"), which then reads as an accent text line instead of a boxed button. */
export const GroupToggleLookContext = createContext(false);

/** Set around an action in the rows at the end of a form: a button there is a full-width text line. */
export const ActionRowLookContext = createContext(false);

export type FieldChrome = {
  readonly shape: FieldShape;
  readonly label: string;
  readonly labelId: string;
  readonly required: boolean;
  readonly hasError: boolean;
  /** What an empty value reads when it inherits: the grey placeholder in the value area. */
  readonly placeholder?: string;
  /** The row's name carries the "changed" marker, so a changed field keeps its row form. */
  readonly changed?: { readonly testId: string | undefined };
};

/** Set by NativeField when the control draws its own row (name left, value right); absent means a stacked field. */
export const FieldChromeContext = createContext<FieldChrome | undefined>(undefined);
