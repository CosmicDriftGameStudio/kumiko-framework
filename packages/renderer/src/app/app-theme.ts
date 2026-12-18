export type DefaultColorScheme = "auto" | "light" | "dark";

export const FRAMEWORK_COLOR_NAMES = [
  "background",
  "foreground",
  "foreground-secondary",
  "foreground-disabled",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "tint",
  "tint-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "destructive-foreground",
  "border",
  "border-strong",
  "border-row",
  "input",
  "ring",
  "sidebar",
  "sidebar-foreground",
  "sidebar-primary",
  "sidebar-primary-foreground",
  "sidebar-accent",
  "sidebar-accent-foreground",
  "sidebar-muted",
  "sidebar-input",
  "sidebar-border",
  "sidebar-ring",
  "status-ok",
  "status-ok-surface",
  "status-warn",
  "status-warn-surface",
  "status-bad",
  "status-bad-surface",
  "status-critical",
  "status-critical-surface",
  "status-neutral",
  "status-neutral-surface",
  "status-active",
  "status-active-surface",
  "status-violet",
  "status-violet-surface",
  "sender-frame",
  "sender-frame-border",
  "sender-sheet",
  "ai-surface",
  "search-hit",
  "search-hit-active",
  "source-mark",
  "syntax-key",
  "syntax-string",
  "syntax-number",
  "syntax-literal",
  "promo",
  "promo-foreground",
  "promo-accent",
  "promo-accent-foreground",
] as const;

export type FrameworkColorName = (typeof FRAMEWORK_COLOR_NAMES)[number];

/** A plain string applies to both modes; `dark` falls back to `light`. */
export type ThemeColorValue = string | { readonly light: string; readonly dark?: string };

export type AppTheme = {
  /** Scheme for visitors without a stored choice. "auto" follows the OS setting.
   *  The FOUC inline script cannot read this value; copy it into the script as a
   *  literal fallback (see the header comment in tokens.ts). */
  readonly defaultColorScheme?: DefaultColorScheme;
  readonly colors?: Readonly<Partial<Record<FrameworkColorName | (string & {}), ThemeColorValue>>>;
  /** Base radius; the sm/md/lg/xl scale derives from it. */
  readonly radius?: string;
  readonly fonts?: {
    readonly sans?: string;
    readonly heading?: string;
    readonly mono?: string;
  };
  readonly shadows?: { readonly card?: string };
  readonly spacing?: { readonly card?: string };
  /** Native apps: "system" (default) is the platform's own look; on iOS that means the system font and system colours, and only the tint comes from the app. "brand" takes fonts, colours, cards, headings and main buttons from the app theme. */
  readonly nativeLook?: "system" | "brand";
};

export function defineAppTheme<Theme extends AppTheme>(theme: Theme): Theme {
  return theme;
}
