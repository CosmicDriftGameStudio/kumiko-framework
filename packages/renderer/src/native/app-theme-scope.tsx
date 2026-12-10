import { type ReactNode, useMemo } from "react";
import { Platform, StatusBar } from "react-native";
import type { AppTheme } from "../app/app-theme.ts";
import { nativeThemeFromAppTheme } from "./app-theme.ts";
import { NativeThemeProvider, useNativeColorScheme } from "./theme.tsx";

/** Theme for the system's light or dark appearance, unless the app theme pins one. */
export function NativeAppThemeScope({
  appTheme,
  children,
}: {
  readonly appTheme: AppTheme | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const scheme = useNativeColorScheme(appTheme?.defaultColorScheme);
  const theme = useMemo(
    () => nativeThemeFromAppTheme(appTheme, scheme, Platform.OS),
    [appTheme, scheme],
  );
  return (
    <NativeThemeProvider theme={theme}>
      <StatusBar barStyle={theme.dark ? "light-content" : "dark-content"} />
      {children}
    </NativeThemeProvider>
  );
}
