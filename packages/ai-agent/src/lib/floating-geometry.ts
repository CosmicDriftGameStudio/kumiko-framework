// @runtime client
import type { FloatingPanelGeometry } from "@cosmicdrift/kumiko-renderer/web";

const FLOATING_WIDTH_PX = 480;
const FLOATING_HEIGHT_PX = 720;
// Wider than FloatingPanel's own 24px so the window reads as a separate assistant, not a docked strip.
const FLOATING_MARGIN_PX = 40;
// Fallback for the renderer's `--shell-header-height` (h-14) when it cannot be read.
export const DEFAULT_SHELL_HEADER_HEIGHT_PX = 56;
const FLOATING_GAP_BELOW_HEADER_PX = 32;

const ROOT_FONT_SIZE_FALLBACK_PX = 16;

/** Resolves the `--shell-header-height` custom property value (`0px`, `3.5rem`); null when it is unset or not a length. */
export function shellHeaderHeightPxFrom(cssValue: string, rootFontSizePx: number): number | null {
  const match = /^(\d+(?:\.\d+)?)(px|rem)$/.exec(cssValue.trim());
  if (match === null) return null;
  const amount = Number(match[1]);
  return match[2] === "rem" ? amount * rootFontSizePx : amount;
}

export function readShellHeaderHeightPx(): number {
  const rootStyle = getComputedStyle(document.documentElement);
  const rootFontSizePx = Number.parseFloat(rootStyle.fontSize) || ROOT_FONT_SIZE_FALLBACK_PX;
  return (
    shellHeaderHeightPxFrom(rootStyle.getPropertyValue("--shell-header-height"), rootFontSizePx) ??
    DEFAULT_SHELL_HEADER_HEIGHT_PX
  );
}

type Viewport = { readonly width: number; readonly height: number };

/** Only used without stored geometry; FloatingPanel clamps the result to the viewport. Starts below the app header and leaves the bottom free, where form footers keep their Save button. */
export function initialFloatingGeometry(
  viewport: Viewport,
  headerHeightPx: number = DEFAULT_SHELL_HEADER_HEIGHT_PX,
): FloatingPanelGeometry {
  const top = headerHeightPx + FLOATING_GAP_BELOW_HEADER_PX;
  return {
    width: FLOATING_WIDTH_PX,
    height: Math.min(FLOATING_HEIGHT_PX, viewport.height - top - FLOATING_MARGIN_PX),
    x: viewport.width - FLOATING_WIDTH_PX - FLOATING_MARGIN_PX,
    y: top,
  };
}
