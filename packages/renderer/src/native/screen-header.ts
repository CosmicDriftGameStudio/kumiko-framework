import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { createContext, type ReactNode } from "react";

/** Set by a card stack entry: what a list on it may do to the navigation header. */
export type ScreenHeaderControl = {
  readonly setActions: (node: ReactNode) => void;
  readonly enableLargeTitle: () => void;
  /** Home-indicator inset below the page, for a bar pinned to its bottom edge. */
  readonly bottomInset: number;
};

export const ScreenHeaderContext = createContext<ScreenHeaderControl | undefined>(undefined);

/** A large title on the page background, without the hairline under the bar. */
export function largeTitleOptions(background: string): NativeStackNavigationOptions {
  return {
    headerLargeTitle: true,
    headerShadowVisible: false,
    headerLargeTitleShadowVisible: false,
    headerStyle: { backgroundColor: background },
    headerLargeStyle: { backgroundColor: background },
  };
}
