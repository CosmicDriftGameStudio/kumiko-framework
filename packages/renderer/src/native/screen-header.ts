import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { createContext } from "react";
import type { HeaderButtonSpec, HeaderSpec } from "./header-bridge.ts";

/** Set by a card stack entry: what a list on it may do to the navigation header. */
export type ScreenHeaderControl = {
  readonly setSpec: (spec: HeaderSpec) => void;
  /** Buttons that stay in the bar next to those of `setSpec`, e.g. the page help; absent in a bare control. */
  readonly setExtraButtons?: (buttons: readonly HeaderButtonSpec[]) => void;
  readonly enableLargeTitle: () => void;
  /** Absent where no navigator owns the title. */
  readonly setTitle?: (title: string) => void;
};

export const ScreenHeaderContext = createContext<ScreenHeaderControl | undefined>(undefined);

/** The system's large title in the navigation bar. */
export function largeTitleOptions(): NativeStackNavigationOptions {
  return { headerLargeTitleEnabled: true };
}
