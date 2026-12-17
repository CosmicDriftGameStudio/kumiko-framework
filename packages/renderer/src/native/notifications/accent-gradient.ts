import { contrastRatio, relativeLuminance } from "../app-theme.ts";
import { channelsOf, mixHex } from "../surface-container.ts";

const HUE_TURN_DEGREES = 38;
// A fully saturated end colour looks harsh beside the accent.
const SOFTENING_SHARE = 0.22;
const CONTRAST_STEPS = 10;

/** The colour with its hue turned by `degrees`; greys stay grey, undefined for anything but a six-digit hex colour. */
export function turnHue(color: string, degrees: number): string | undefined {
  const channels = channelsOf(color);
  if (channels === undefined) return undefined;
  const [red = 0, green = 0, blue = 0] = channels;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const spread = max - min;
  if (spread === 0) return color;
  const sector =
    max === red
      ? (green - blue) / spread
      : max === green
        ? (blue - red) / spread + 2
        : (red - green) / spread + 4;
  const hue = (sector * 60 + degrees + 720) % 360;
  const turned = [0, 240, 120].map((offset) => {
    const distance = Math.abs(((hue + offset) % 360) / 60 - 3) - 1;
    return Math.round(min + spread * Math.min(1, Math.max(0, distance)));
  });
  return `#${turned.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function contrastBetween(first: string, second: string): number {
  return contrastRatio(relativeLuminance(first) ?? 0, relativeLuminance(second) ?? 0);
}

/** A gradient from the app's accent colour to a soft neighbour on the colour wheel; a label on it reads nowhere worse than on the plain accent. */
export function accentGradientOf(accent: string, label: string): string | undefined {
  const turned = turnHue(accent, HUE_TURN_DEGREES);
  const labelLuminance = relativeLuminance(label);
  if (turned === undefined || labelLuminance === undefined) return undefined;
  const soft = mixHex(turned, "#808080", SOFTENING_SHARE) ?? turned;
  const away = labelLuminance > (relativeLuminance(accent) ?? 0) ? "#000000" : "#ffffff";
  const ends = Array.from(
    { length: CONTRAST_STEPS + 1 },
    (_, step) => mixHex(soft, away, step / CONTRAST_STEPS) ?? soft,
  );
  const wanted = contrastBetween(accent, label);
  const end = ends.find((candidate) => contrastBetween(candidate, label) >= wanted) ?? accent;
  return `linear-gradient(150deg, ${accent} 25%, ${end} 100%)`;
}
