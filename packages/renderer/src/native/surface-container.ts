import type { NativeTheme } from "./palette.ts";

const HEX_COLOR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
const TINT_SHARE = 0.08;

function channelsOf(color: string): readonly number[] | undefined {
  const match = HEX_COLOR.exec(color);
  return match === null ? undefined : match.slice(1).map((channel) => Number.parseInt(channel, 16));
}

/** Material 3 surfaceContainer: the page surface moved a step toward the text colour; colours that are not hex fall back to the card. */
export function surfaceContainerOf(theme: NativeTheme): string {
  const surface = channelsOf(theme.background);
  const ink = channelsOf(theme.foreground);
  if (surface === undefined || ink === undefined) return theme.card;
  const mixed = surface.map((channel, index) =>
    Math.round(channel + ((ink[index] ?? channel) - channel) * TINT_SHARE),
  );
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}
