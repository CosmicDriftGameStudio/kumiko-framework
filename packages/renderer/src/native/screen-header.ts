import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { createContext, useLayoutEffect } from "react";
import { Platform } from "react-native";
import type { HeaderButtonSpec, HeaderSpec } from "./header-bridge.ts";
import { fontFamilyStyle, type NativeTheme } from "./palette.ts";

/** Set by a card stack entry: what a list on it may do to the navigation header. */
export type ScreenHeaderControl = {
  /** Title of the page; the check mark of a form on it is named against it. */
  readonly title?: string;
  readonly setSpec: (spec: HeaderSpec) => void;
  /** Buttons that stay in the bar next to those of `setSpec`, e.g. the page help; absent in a bare control. */
  readonly setExtraButtons?: (buttons: readonly HeaderButtonSpec[]) => void;
  readonly enableLargeTitle: () => void;
  /** Absent where no navigator owns the title. `small` keeps it in the bar while a large title is on. */
  readonly setTitle?: (title: string, look?: "small") => void;
};

export const ScreenHeaderContext = createContext<ScreenHeaderControl | undefined>(undefined);

/** Switches the large title on before the first paint: a list laid out under the small bar (rows from cache) would stay scrolled when the title grows afterwards. */
export function useLargeTitle(header: ScreenHeaderControl | undefined): void {
  useLayoutEffect(() => header?.enableLargeTitle(), [header]);
}

/** No rule under the bar: it shares the page's background, like the system apps; on iOS the bar has none of its own. */
export function pageLookOptions(
  background: string,
  headingFontFamily?: string,
  ownBarBackground = true,
): NativeStackNavigationOptions {
  return {
    headerShadowVisible: false,
    // iOS 26 draws its scroll-edge effect only on a bar without its own background; native-stack would fill an unset one with the card colour.
    headerStyle: {
      backgroundColor: Platform.OS === "ios" && !ownBarBackground ? "transparent" : background,
    },
    contentStyle: { backgroundColor: background },
    ...(headingFontFamily !== undefined && {
      headerTitleStyle: fontFamilyStyle(headingFontFamily),
    }),
  };
}

export function headingFontOf(theme: NativeTheme): string | undefined {
  return theme.headingFontFamily ?? theme.fontFamily;
}

/** Puts the app's heading font on the title and the large title; without a custom font the system font stays. */
export function withHeadingFont(
  options: NativeStackNavigationOptions,
  headingFontFamily: string | undefined,
): NativeStackNavigationOptions {
  if (headingFontFamily === undefined) return options;
  return {
    ...options,
    headerTitleStyle: { ...options.headerTitleStyle, ...fontFamilyStyle(headingFontFamily) },
    headerLargeTitleStyle: {
      ...options.headerLargeTitleStyle,
      ...fontFamilyStyle(headingFontFamily),
    },
  };
}

// The system cuts a large title off instead of shrinking it; German compounds run past a phone's width. The size shrinks only down to LONG_TITLE_MIN_SIZE, so titles beyond ~30 characters are still cut off.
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
 * transparent bar shows the page background. Android has no system large title and keeps the page look's colour.
 */
export function largeTitleOptions(title = ""): NativeStackNavigationOptions {
  return {
    headerLargeTitleEnabled: true,
    ...(Platform.OS === "android" ? {} : { headerStyle: {} }),
    // Always present: the navigator merges options, so a short title has to undo the size of a long one.
    headerLargeTitleStyle:
      title.length > LONG_TITLE_LENGTH
        ? { fontSize: longTitleSize(title.length), fontWeight: "bold" }
        : {},
  };
}
