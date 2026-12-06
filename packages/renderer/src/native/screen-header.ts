import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { createContext } from "react";
import type { HeaderSpec } from "./header-bridge.ts";

/** Set by a card stack entry: what a list on it may do to the navigation header. */
export type ScreenHeaderControl = {
  readonly setSpec: (spec: HeaderSpec) => void;
  readonly enableLargeTitle: () => void;
};

export const ScreenHeaderContext = createContext<ScreenHeaderControl | undefined>(undefined);

/** The system's large title in the navigation bar. */
export function largeTitleOptions(): NativeStackNavigationOptions {
  return { headerLargeTitleEnabled: true };
}
