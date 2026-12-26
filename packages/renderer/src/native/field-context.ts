import { type ComponentType, createContext, type ReactNode, type RefObject } from "react";
import type { HostInstance } from "react-native";

/** Set by a grid cell with `onFieldBlur`: text controls inside it call it when they lose focus. */
export const FieldBlurContext = createContext<(() => void) | undefined>(undefined);

/** Set by NativeField: the label of the field, for the control inside it. */
export const FieldLabelContext = createContext<string | undefined>(undefined);

/** Set by NativeField: the text control inside stores its focus callback here so a tap on the stacked label can reach it. */
export const FieldFocusRefContext = createContext<RefObject<(() => void) | null> | undefined>(
  undefined,
);

/** "banner" is only a target while no field has an error. */
export type ErrorTargetKind = "field" | "banner";

export type ErrorFieldRegistry = {
  readonly add: (id: string, ref: RefObject<HostInstance | null>, kind: ErrorTargetKind) => void;
  readonly remove: (id: string) => void;
};

/** Set by NativeForm: fields with an error and error banners register so the form can scroll to the first one. */
export const ErrorFieldRegistryContext = createContext<ErrorFieldRegistry | undefined>(undefined);

/** "cards": a radio list drawn as its own card; the field only adds the heading above it. "group": the control is a whole group of rows (a checkbox list), so the field draws no card around it. */
export type FieldShape = "line" | "area" | "choice" | "switch" | "group" | "cards";

/** Set around a row group: its own toggle ("Select all") becomes an accent text row, drawn by this component as the last row of the group's card. */
export const GroupToggleLookContext = createContext<
  ComponentType<{ readonly children: ReactNode }> | undefined
>(undefined);

/** Set around an action in the rows at the end of a form: a button there is a full-width text line. */
export const ActionRowLookContext = createContext(false);

/** A form counts the fields it draws; a field reports itself and returns its removal. */
export const FieldPresenceContext = createContext<(() => () => void) | undefined>(undefined);

/** Set on Android around an empty state: its buttons are Material 3 filled buttons with fully rounded ends. */
export const PillButtonLookContext = createContext(false);

export type FieldChrome = {
  readonly shape: FieldShape;
  readonly label: string;
  readonly labelId: string;
  readonly required: boolean;
  readonly hasError: boolean;
  /** Android: the control is a Material outlined text field instead of a grouped row. */
  readonly outlined?: boolean;
};

/** Set by NativeField when the control draws its own row (name left, value right); absent means a stacked field. */
export const FieldChromeContext = createContext<FieldChrome | undefined>(undefined);
