import type { DashboardStatTone } from "@cosmicdrift/kumiko-types/screen";
import type { ToastIntent } from "../headless/contracts/index.ts";
import type { BannerProps, ProgressTone } from "../primitives.tsx";
import type { StatusBadgeOptionTone } from "../status-tone.ts";
import type { NativeColorField, NativeTheme } from "./palette.ts";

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

export type FillGroup = "ok" | "warn" | "bad" | "active" | "neutral" | "brand";

export const FILL_GROUP: Readonly<Record<NativeToneName, FillGroup>> = {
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

// Deep enough in both schemes for small white text (4.5:1), which the bright tile fills are not.
const CARD_FILLS = { ok: "#157F43", warn: "#A35A00", negative: "#D92D20" } as const;

/** The fill of a whole card that carries white text. */
export function toneCardFill(tone: keyof typeof CARD_FILLS): string {
  return CARD_FILLS[tone];
}
