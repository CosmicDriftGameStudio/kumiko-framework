import { createContext, type ReactNode, useContext, useMemo } from "react";
import { COLORS, type NativeTheme } from "./palette.ts";

const ThemeContext = createContext<NativeTheme>(COLORS);

export function NativeThemeProvider({
  theme,
  children,
}: {
  readonly theme: NativeTheme;
  readonly children: ReactNode;
}): ReactNode {
  return <ThemeContext value={theme}>{children}</ThemeContext>;
}

export function useNativeTheme(): NativeTheme {
  return useContext(ThemeContext);
}

export type ThemedStyles<TStyles extends object> = {
  readonly create: (theme: NativeTheme) => TStyles;
  readonly cache: WeakMap<NativeTheme, TStyles>;
};

export function createThemedStyles<TStyles extends object>(
  create: (theme: NativeTheme) => TStyles,
): ThemedStyles<TStyles> {
  return { create, cache: new WeakMap() };
}

// One style object per theme, shared by every component instance (list rows would otherwise build one each).
export function useThemedStyles<TStyles extends object>(themed: ThemedStyles<TStyles>): TStyles {
  const theme = useNativeTheme();
  return useMemo(() => {
    const cached = themed.cache.get(theme);
    if (cached !== undefined) return cached;
    const created = themed.create(theme);
    themed.cache.set(theme, created);
    return created;
  }, [themed, theme]);
}
