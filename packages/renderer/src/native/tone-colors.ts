import type { DashboardStatTone } from "@cosmicdrift/kumiko-types/screen";
import type { ToastIntent } from "../headless/contracts/index.ts";
import type { BannerProps, ProgressTone } from "../primitives.tsx";
import type { StatusBadgeOptionTone } from "../status-tone.ts";
import {
  IOS_LIGHT_TONE_FILLS,
  isSystemLook,
  type NativeColorField,
  type NativeTheme,
} from "./palette.ts";

type BannerVariant = NonNullable<BannerProps["variant"]>;

/** Every tone word any display primitive of the contract uses. */
export type NativeToneName =
  StatusBadgeOptionTone | BannerVariant | ProgressTone | DashboardStatTone | ToastIntent;

type ToneFields = { readonly text: NativeColorField; readonly surface: NativeColorField };

const OK: ToneFields = { text: "statusOk", surface: "statusOkSurface" };
const WARN: ToneFields = { text: "statusWarn", surface: "statusWarnSurface" };
const BAD: ToneFields = { text: "statusBad", surface: "statusBadSurface" };
const CRITICAL: ToneFields = { text: "statusCritical", surface: "statusCriticalSurface" };
const NEUTRAL: ToneFields = { text: "statusNeutral", surface: "statusNeutralSurface" };
const ACTIVE: ToneFields = { text: "statusActive", surface: "statusActiveSurface" };
const BRAND: ToneFields = { text: "primary", surface: "secondary" };

export const TONE_FIELDS: Readonly<Record<NativeToneName, ToneFields>> = {
  ok: OK,
  success: OK,
  warn: WARN,
  warning: WARN,
  bad: BAD,
  error: BAD,
  negative: BAD,
  critical: CRITICAL,
  danger: CRITICAL,
  muted: NEUTRAL,
  loading: NEUTRAL,
  hint: NEUTRAL,
  info: ACTIVE,
  // The palette has no violet; the active tone is the closest cool one.
  violet: ACTIVE,
  accent: BRAND,
  primary: BRAND,
  assist: BRAND,
  positive: BRAND,
  default: BRAND,
};

/** The one tone to color mapping of the native display primitives. */
export function toneColors(
  theme: NativeTheme,
  tone: NativeToneName,
): { readonly text: string; readonly surface: string } {
  const fields = TONE_FIELDS[tone];
  return { text: theme[fields.text], surface: theme[fields.surface] };
}

function isNativeToneName(word: string): word is NativeToneName {
  return Object.hasOwn(TONE_FIELDS, word);
}

/** A list tone word ("neutral" included) as a native tone; unknown words give undefined. */
export function toneNameOf(word: string): NativeToneName | undefined {
  if (word === "neutral") return "muted";
  return isNativeToneName(word) ? word : undefined;
}

type FillGroup = "ok" | "warn" | "bad" | "active" | "neutral" | "brand";

const FILL_GROUP: Readonly<Record<NativeToneName, FillGroup>> = {
  ok: "ok",
  success: "ok",
  warn: "warn",
  warning: "warn",
  bad: "bad",
  error: "bad",
  negative: "bad",
  critical: "bad",
  danger: "bad",
  muted: "neutral",
  loading: "neutral",
  hint: "neutral",
  info: "active",
  violet: "active",
  accent: "brand",
  primary: "brand",
  assist: "brand",
  positive: "brand",
  default: "brand",
};

/** The system apps mark only what departs from the normal state: a warning or a failure. */
export function isExceptionTone(tone: NativeToneName | undefined): tone is NativeToneName {
  return tone !== undefined && (FILL_GROUP[tone] === "warn" || FILL_GROUP[tone] === "bad");
}

/** The settled, positive state ("active", "rented") that a row need not repeat. */
export function isSettledTone(tone: NativeToneName | undefined): boolean {
  return tone !== undefined && FILL_GROUP[tone] === "ok";
}

// Strong fills for tiles and dots, where the soft surface and text colors are too pale.
const FILLS = {
  light: { ok: "#22B35E", warn: "#F2B53A", bad: "#D92D20", active: "#7C8DB5", neutral: "#6B7280" },
  dark: { ok: "#3DD47F", warn: "#E5A50A", bad: "#F97066", active: "#A9B6D6", neutral: "#7B8392" },
} as const;

// Deep enough in both schemes for small white text (4.5:1), which the bright tile fills are not.
const CARD_FILLS = { ok: "#157F43", warn: "#A35A00", negative: "#D92D20" } as const;

/** The fill of a whole card that carries white text. */
export function toneCardFill(tone: keyof typeof CARD_FILLS): string {
  return CARD_FILLS[tone];
}

// The iOS system look fills with the system tones, which the theme already holds.
const SYSTEM_FILL_FIELD: Readonly<
  Record<
    Exclude<FillGroup, "brand">,
    "statusOk" | "statusWarn" | "statusBad" | "statusNeutral" | "primary"
  >
> = {
  ok: "statusOk",
  warn: "statusWarn",
  bad: "statusBad",
  neutral: "statusNeutral",
  active: "primary",
};

/** The strong fill color of a tone; brand tones take the theme's primary. */
export function toneFill(theme: NativeTheme, tone: NativeToneName): string {
  const group = FILL_GROUP[tone];
  if (group === "brand") return theme.primary;
  if (isSystemLook(theme)) {
    if (!theme.dark && (group === "ok" || group === "warn" || group === "bad")) {
      return IOS_LIGHT_TONE_FILLS[group];
    }
    return theme[SYSTEM_FILL_FIELD[group]];
  }
  return FILLS[theme.dark ? "dark" : "light"][group];
}
