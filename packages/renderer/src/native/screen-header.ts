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

/** No rule under the bar: it shares the page's background, like the system apps. */
export function pageLookOptions(background: string): NativeStackNavigationOptions {
  return {
    headerShadowVisible: false,
    headerStyle: { backgroundColor: background },
    contentStyle: { backgroundColor: background },
  };
}

// The system cuts a large title off instead of shrinking it; German compounds run past a phone's width.
const LONG_TITLE_LENGTH = 20;
const LONG_TITLE_MAX_SIZE = 28;
const LONG_TITLE_MIN_SIZE = 20;
// Bold text of size s takes about 0.6 s per character; this is what 370 points of a phone's width hold.
const LONG_TITLE_SIZE_TIMES_LENGTH = 616;

function longTitleSize(length: number): number {
  const fitting = Math.floor(LONG_TITLE_SIZE_TIMES_LENGTH / length);
  return Math.min(LONG_TITLE_MAX_SIZE, Math.max(LONG_TITLE_MIN_SIZE, fitting));
}

/**
 * The system's large title in the navigation bar. An explicit header background makes the large title invisible
 * (native-stack leaves the bar transparent only without one), so the page look's colour is dropped here and the
 * transparent bar shows the page background.
 */
export function largeTitleOptions(title = ""): NativeStackNavigationOptions {
  return {
    headerLargeTitleEnabled: true,
    headerStyle: {},
    // Always present: the navigator merges options, so a short title has to undo the size of a long one.
    headerLargeTitleStyle:
      title.length > LONG_TITLE_LENGTH
        ? { fontSize: longTitleSize(title.length), fontWeight: "bold" }
        : {},
  };
}
