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
