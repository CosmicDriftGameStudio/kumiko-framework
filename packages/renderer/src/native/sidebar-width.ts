const LANDSCAPE_SIDEBAR_WIDTH = 320;
const PORTRAIT_SIDEBAR_WIDTH = 270;

/** A portrait tablet gives the sidebar less room, so the detail column keeps its share and an address fits. */
export function isPortraitWindow(window: {
  readonly width: number;
  readonly height: number;
}): boolean {
  return window.height > window.width;
}

export function drawnSidebarWidthOf(window: {
  readonly width: number;
  readonly height: number;
}): number {
  return isPortraitWindow(window) ? PORTRAIT_SIDEBAR_WIDTH : LANDSCAPE_SIDEBAR_WIDTH;
}
