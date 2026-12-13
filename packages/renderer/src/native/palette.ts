import { withColorRoles } from "./surface-container.ts";

const LIGHT_COLORS = {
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
  statusOk: "#1d5e36",
  statusOkSurface: "#e6f2ea",
  statusWarn: "#7a4b00",
  statusWarnSurface: "#fbf0d9",
  statusBad: "#9b2c23",
  statusBadSurface: "#f9e5e2",
  statusCritical: "#7f1d16",
  statusCriticalSurface: "#f4d3ce",
  statusNeutral: "#474b50",
  statusNeutralSurface: "#f0eee8",
  statusActive: "#205265",
  statusActiveSurface: "#e1edf2",
} as const;

export type NativeColorField = keyof typeof LIGHT_COLORS;

export type NativeColorRoles = {
  readonly primaryContainer: string;
  readonly onPrimaryContainer: string;
  readonly secondaryContainer: string;
  readonly onSecondaryContainer: string;
  readonly surfaceContainerHighest: string;
  readonly outline: string;
};

export type NativeBaseTheme = { readonly [Field in NativeColorField]: string } & {
  /** The app's own main colour, kept when `primary` takes the system accent: for the one big button of a brand page. Everything else stays `primary`. */
  readonly brand?: string;
  readonly brandForeground?: string;
  /** The app's own look (edged cards, large headings, buttons in `brand`) instead of the platform's. */
  readonly brandLook?: boolean;
  /** System chrome (navigation bar, status bar) follows this, not the colors. */
  readonly dark: boolean;
  /** Base radius in points; smaller steps derive from it (see radiusScale). */
  readonly radius: number;
  readonly fontFamily?: string | undefined;
  readonly headingFontFamily?: string | undefined;
};

export type NativeTheme = NativeBaseTheme & NativeColorRoles;

// 0.5rem, the web default radius, at 16 points per rem.
export const DEFAULT_RADIUS = 8;

// Neutral grey that reads on both the light and the dark card.
export const PRESS_RIPPLE = { color: "rgba(120,120,128,0.24)", foreground: true } as const;

/** Default light palette; the native components read their colors from the theme context, with this as its default. */
export const COLORS: NativeTheme = withColorRoles({
  ...LIGHT_COLORS,
  brand: LIGHT_COLORS.primary,
  brandForeground: LIGHT_COLORS.primaryForeground,
  dark: false,
  radius: DEFAULT_RADIUS,
});

export const DARK_COLORS: NativeTheme = withColorRoles({
  primary: "#ecebe7",
  primaryForeground: "#1a1a19",
  card: "#1a1a19",
  foreground: "#ecebe7",
  mutedForeground: "#a3a19a",
  background: "#121211",
  secondary: "#232321",
  destructive: "#b8483d",
  destructiveForeground: "#ffffff",
  borderStrong: "#484641",
  borderRow: "#2a2926",
  statusOk: "#86d39f",
  statusOkSurface: "#173322",
  statusWarn: "#edbe6a",
  statusWarnSurface: "#3a2a10",
  statusBad: "#f3a89f",
  statusBadSurface: "#3b1d1a",
  statusCritical: "#ffb4aa",
  statusCriticalSurface: "#4a1a16",
  statusNeutral: "#c2c0b9",
  statusNeutralSurface: "#2a2926",
  statusActive: "#7fb3c9",
  statusActiveSurface: "#14303c",
  brand: "#ecebe7",
  brandForeground: "#1a1a19",
  dark: true,
  radius: DEFAULT_RADIUS,
});

/** The web scale (sm = r-4, md = r-2, lg = r, xl = r+4), floored at 0. */
export function radiusScale(base: number): {
  readonly sm: number;
  readonly md: number;
  readonly lg: number;
  readonly xl: number;
} {
  return { sm: Math.max(0, base - 4), md: Math.max(0, base - 2), lg: base, xl: base + 4 };
}

/** The hairline around a card in the brand look; the system look has none. */
export function cardEdgeStyle(colors: NativeTheme): {
  readonly borderWidth?: number;
  readonly borderColor?: string;
} {
  return colors.brandLook === true ? { borderWidth: 1, borderColor: colors.borderRow } : {};
}

/** The card that holds neighbouring form rows. */
export function fieldCardShape(colors: NativeTheme): {
  readonly borderRadius: number;
  readonly borderWidth: number;
  readonly borderColor: string;
} {
  return {
    borderRadius: radiusScale(colors.radius).xl + 6,
    borderWidth: 1,
    borderColor: colors.borderRow,
  };
}

/** The two colours of a main button. */
export function mainButtonColors(colors: NativeTheme): {
  readonly fill: string;
  readonly label: string;
} {
  return colors.brandLook === true
    ? {
        fill: colors.brand ?? colors.primary,
        label: colors.brandForeground ?? colors.primaryForeground,
      }
    : { fill: colors.primary, label: colors.primaryForeground };
}

export function fontFamilyStyle(fontFamily: string | undefined): { readonly fontFamily?: string } {
  return fontFamily === undefined ? {} : { fontFamily };
}
