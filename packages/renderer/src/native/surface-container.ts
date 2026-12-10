import type { NativeBaseTheme, NativeColorRoles, NativeTheme } from "./palette.ts";

const HEX_COLOR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
const TINT_SHARE = 0.08;
// Shares of the Material 3 tonal steps, measured from the page surface toward the text colour.
const SECONDARY_CONTAINER_SHARE = 0.14;
const HIGHEST_CONTAINER_SHARE = 0.12;
const OUTLINE_SHARE = 0.5;
const PRIMARY_CONTAINER_SHARE = 0.18;
const ON_PRIMARY_CONTAINER_INK_SHARE = 0.7;

export function channelsOf(color: string): readonly number[] | undefined {
  const match = HEX_COLOR.exec(color);
  return match === null ? undefined : match.slice(1).map((channel) => Number.parseInt(channel, 16));
}

/** `share` of the way from `from` to `to`; undefined when either is not a six-digit hex colour. */
export function mixHex(from: string, to: string, share: number): string | undefined {
  const start = channelsOf(from);
  const end = channelsOf(to);
  if (start === undefined || end === undefined) return undefined;
  const mixed = start.map((channel, index) =>
    Math.round(channel + ((end[index] ?? channel) - channel) * share),
  );
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/** Material 3 surfaceContainer: the page surface moved a step toward the text colour; colours that are not hex fall back to the card. */
export function surfaceContainerOf(theme: NativeTheme): string {
  return mixHex(theme.background, theme.foreground, TINT_SHARE) ?? theme.card;
}

/** The Material 3 container and outline roles, derived from the app's own primary, background and foreground so a brand colour carries through. */
export function colorRolesOf(
  base: Pick<
    NativeBaseTheme,
    "primary" | "background" | "foreground" | "secondary" | "borderStrong"
  >,
): NativeColorRoles {
  const { primary, background, foreground } = base;
  return {
    primaryContainer: mixHex(background, primary, PRIMARY_CONTAINER_SHARE) ?? base.secondary,
    onPrimaryContainer: mixHex(primary, foreground, ON_PRIMARY_CONTAINER_INK_SHARE) ?? foreground,
    secondaryContainer: mixHex(background, foreground, SECONDARY_CONTAINER_SHARE) ?? base.secondary,
    onSecondaryContainer: foreground,
    surfaceContainerHighest:
      mixHex(background, foreground, HIGHEST_CONTAINER_SHARE) ?? base.secondary,
    outline: mixHex(background, foreground, OUTLINE_SHARE) ?? base.borderStrong,
  };
}

export function withColorRoles(base: NativeBaseTheme): NativeTheme {
  return { ...base, ...colorRolesOf(base) };
}
