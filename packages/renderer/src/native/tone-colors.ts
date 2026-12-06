import type { DashboardStatTone } from "@cosmicdrift/kumiko-types/screen";
import type { ToastIntent } from "../headless/contracts/index.ts";
import type { BannerProps, ProgressTone } from "../primitives.tsx";
import type { StatusBadgeOptionTone } from "../status-tone.ts";
import type { NativeColorField, NativeTheme } from "./palette.ts";

type BannerVariant = NonNullable<BannerProps["variant"]>;

/** Every tone word any display primitive of the contract uses. */
export type NativeToneName =
  | StatusBadgeOptionTone
  | BannerVariant
  | ProgressTone
  | DashboardStatTone
  | ToastIntent;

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
