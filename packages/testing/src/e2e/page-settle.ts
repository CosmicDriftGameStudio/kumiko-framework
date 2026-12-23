import { expect, type Page, type Request } from "@playwright/test";

export const DEFAULT_REDUCED_MOTION = "reduce" as const;
export type ReducedMotionOption = "reduce" | "no-preference";

// EventSource (hot-reload, live events) has its own resource type, so a
// never-ending stream does not count as an in-flight data request.
const DATA_REQUEST_TYPES: ReadonlySet<string> = new Set(["fetch", "xhr"]);
const STABLE_POLLS = 2;

function isMainFrameNavigationRequest(page: Page, request: Request): boolean {
  if (!request.isNavigationRequest() || request.serviceWorker() !== null) return false;
  try {
    return request.frame() === page.mainFrame();
  } catch {
    return false;
  }
}

// Chromium drops the old document's fetches on a cross-document navigation
// (reload, goto, location.href) without requestfinished or requestfailed, so
// they would stay in flight forever. framenavigated alone can't tell that commit
// apart from a pushState in the still-live old document, which must keep them:
// only a framenavigated after the navigation request's response is a new
// document (a delayed navigation response leaves the old document running).
export function countInFlightDataRequests(page: Page): () => number {
  const inFlight = new Set<Request>();
  let navigation: { readonly request: Request; responded: boolean } | undefined;
  page.on("request", (request) => {
    if (DATA_REQUEST_TYPES.has(request.resourceType())) inFlight.add(request);
    else if (isMainFrameNavigationRequest(page, request)) {
      navigation = { request, responded: false };
    }
  });
  page.on("response", (response) => {
    if (navigation?.request === response.request()) navigation.responded = true;
  });
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && navigation?.responded) {
      navigation = undefined;
      inFlight.clear();
    }
  });
  page.on("requestfinished", (request) => {
    inFlight.delete(request);
  });
  page.on("requestfailed", (request) => {
    inFlight.delete(request);
    // A navigation that never commits (204, download) leaves the old document alive.
    if (request === navigation?.request) navigation = undefined;
  });
  return () => inFlight.size;
}

function pageFingerprint(): string {
  return [
    document.fonts.status,
    document.documentElement.scrollWidth,
    document.documentElement.scrollHeight,
    document.body.getElementsByTagName("*").length,
    document.getAnimations().filter((animation) => animation.playState === "running").length,
  ].join(":");
}

// Replaces fixed sleeps: settled = no data request in flight and an unchanged
// DOM/scroll-size/animation fingerprint over STABLE_POLLS consecutive polls.
export async function waitForSettledPage(
  page: Page,
  inFlightDataRequests: () => number,
): Promise<void> {
  let previous: string | undefined;
  let stablePolls = 0;
  await expect
    .poll(
      async () => {
        const current = await page.evaluate(pageFingerprint);
        stablePolls = current === previous && inFlightDataRequests() === 0 ? stablePolls + 1 : 0;
        previous = current;
        return stablePolls;
      },
      {
        message: "page never settled (data requests in flight or DOM still changing)",
        intervals: [100],
      },
    )
    .toBeGreaterThanOrEqual(STABLE_POLLS);
}

export const inFlightTrackersByPage = new WeakMap<Page, () => number>();

/**
 * Starts counting in-flight data requests (fetch/xhr) on `page`; idempotent per
 * page. Call it before the first navigation (a fixture or beforeEach) so that
 * captureScreenshot() also sees requests started by the initial page load.
 * Requests that began before registration are invisible to it.
 */
export function trackInFlightRequests(page: Page): () => number {
  const existing = inFlightTrackersByPage.get(page);
  if (existing !== undefined) return existing;
  const tracker = countInFlightDataRequests(page);
  inFlightTrackersByPage.set(page, tracker);
  return tracker;
}
