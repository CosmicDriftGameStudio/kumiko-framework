import { IOS_LIGHT_TONE_FILLS, type NativeTheme } from "./palette.ts";
import { isSystemLook } from "./system-look.ts";
import { FILL_GROUP, type FillGroup, type NativeToneName } from "./tone-colors.ts";

// Strong fills for tiles and dots, where the soft surface and text colors are too pale.
const FILLS = {
  light: { ok: "#22B35E", warn: "#F2B53A", bad: "#D92D20", active: "#7C8DB5", neutral: "#6B7280" },
  dark: { ok: "#3DD47F", warn: "#E5A50A", bad: "#F97066", active: "#A9B6D6", neutral: "#7B8392" },
} as const;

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
