const LANDSCAPE_SIDEBAR_WIDTH = 320;
const PORTRAIT_SIDEBAR_WIDTH = 270;

/** A portrait tablet gives the sidebar less room, so the detail column keeps its share and an address fits. */
export function isPortraitWindow(windowSize: {
  readonly width: number;
  readonly height: number;
}): boolean {
  return windowSize.height > windowSize.width;
}

export function drawnSidebarWidthOf(windowSize: {
  readonly width: number;
  readonly height: number;
}): number {
  return isPortraitWindow(windowSize) ? PORTRAIT_SIDEBAR_WIDTH : LANDSCAPE_SIDEBAR_WIDTH;
}
