import { channelsOf, mixHex } from "../surface-container.ts";

const HUE_TURN_DEGREES = 28;
const END_SHARE = 0.12;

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

/** A gradient from the app's accent colour to its neighbour on the colour wheel; the end moves away from the label colour, so text stays readable. */
export function accentGradientOf(accent: string, isDarkLabel: boolean): string | undefined {
  const away = isDarkLabel ? "#ffffff" : "#000000";
  const end = mixHex(turnHue(accent, HUE_TURN_DEGREES) ?? accent, away, END_SHARE);
  if (end === undefined) return undefined;
  return `linear-gradient(150deg, ${accent} 30%, ${end} 100%)`;
}
