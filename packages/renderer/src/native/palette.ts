// Default light palette; the native components read their colors from the theme context, with this as its default.
export const COLORS = {
  primary: "#1a1c1e",
  primaryForeground: "#ffffff",
  card: "#ffffff",
  foreground: "#1a1c1e",
  mutedForeground: "#5f6368",
  background: "#f3f2ee",
  secondary: "#f6f5f1",
  destructive: "#9b2c23",
  destructiveForeground: "#ffffff",
  borderStrong: "#cfccc3",
  borderRow: "#eceae4",
} as const;

export type NativeTheme = { readonly [Field in keyof typeof COLORS]: string };
