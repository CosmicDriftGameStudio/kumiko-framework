import { describe, expect, test } from "bun:test";
import type { ToastIntent } from "../../headless/contracts/index.ts";
import type { BannerProps, ProgressTone } from "../../primitives.tsx";
import type { StatusBadgeOptionTone } from "../../status-tone.ts";
import { contrastRatio, relativeLuminance } from "../app-theme.ts";
import { COLORS, DARK_COLORS } from "../palette.ts";
import { type NativeToneName, TONE_FIELDS, toneCardFill, toneColors } from "../tone-colors.ts";

// Record types make the lists exhaustive: a tone added to a contract fails the typecheck here.
const BADGE_TONES: Record<StatusBadgeOptionTone, true> = {
  ok: true,
  warn: true,
  bad: true,
  critical: true,
  muted: true,
  accent: true,
  violet: true,
};
const BANNER_TONES: Record<NonNullable<BannerProps["variant"]>, true> = {
  error: true,
  info: true,
  loading: true,
  warning: true,
  primary: true,
  hint: true,
  ok: true,
  assist: true,
};
const PROGRESS_TONES: Record<ProgressTone, true> = {
  default: true,
  success: true,
  warn: true,
  danger: true,
};
const STAT_TONES: Record<"default" | "positive" | "ok" | "warn" | "negative", true> = {
  default: true,
  positive: true,
  ok: true,
  warn: true,
  negative: true,
};
const TOAST_TONES: Record<ToastIntent, true> = {
  info: true,
  success: true,
  warning: true,
  error: true,
};

const CONTRACT_TONES = [
  ...Object.keys(BADGE_TONES),
  ...Object.keys(BANNER_TONES),
  ...Object.keys(PROGRESS_TONES),
  ...Object.keys(STAT_TONES),
  ...Object.keys(TOAST_TONES),
];

function isNativeTone(tone: string): tone is NativeToneName {
  return Object.hasOwn(TONE_FIELDS, tone);
}

describe("toneColors", () => {
  test.each(CONTRACT_TONES)("tone %s has a text and a surface color in light and dark", (tone) => {
    if (!isNativeTone(tone)) throw new Error(`tone ${tone} has no native colors`);
    for (const theme of [COLORS, DARK_COLORS]) {
      const { text, surface } = toneColors(theme, tone);
      expect(text).toMatch(/^#[0-9a-f]{6}$/i);
      expect(surface).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  test("the status tones use the theme's status colors", () => {
    expect(toneColors(COLORS, "ok").text).toBe(COLORS.statusOk);
    expect(toneColors(DARK_COLORS, "bad").surface).toBe(DARK_COLORS.statusBadSurface);
    expect(toneColors(COLORS, "warning")).toEqual(toneColors(COLORS, "warn"));
  });
});

describe("toneCardFill", () => {
  test.each(["ok", "warn", "negative"] as const)(
    "small white text is readable on a %s card",
    (tone) => {
      const fill = relativeLuminance(toneCardFill(tone));
      if (fill === undefined) throw new Error("not a hex color");
      expect(contrastRatio(fill, 1)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
