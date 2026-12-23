import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { type Page, errors as playwrightErrors } from "@playwright/test";
import {
  DEFAULT_REDUCED_MOTION,
  inFlightTrackersByPage,
  type ReducedMotionOption,
  trackInFlightRequests,
  waitForSettledPage,
} from "./page-settle";
import {
  assertPresentableMappings,
  type PresentIdentity,
  presentIdentitiesOnPage,
  restoreIdentitiesOnPage,
} from "./present-identities";
import { SCREENSHOT_DIR_ENV } from "./screenshot-dir";

// Bounded because a page holding an EventSource (dev hot-reload) never goes network-idle.
const UNTRACKED_PAGE_IDLE_TIMEOUT_MS = 3_000;

async function waitForNetworkIdleBestEffort(page: Page): Promise<void> {
  try {
    await page.waitForLoadState("networkidle", { timeout: UNTRACKED_PAGE_IDLE_TIMEOUT_MS });
  } catch (error) {
    if (!(error instanceof playwrightErrors.TimeoutError)) throw error;
  }
}

// "viewport": what the window shows. "fullPage": Playwright's document-height
// capture, which renders a sticky sidebar floating mid-page. "content": grows the
// viewport until nothing overflows, including WorkspaceShell's internally
// scrolling `overflow-auto` containers that document.scrollHeight never sees.
export type CaptureFit = "viewport" | "fullPage" | "content";

export interface CaptureScreenshotOptions {
  readonly reducedMotion?: ReducedMotionOption;
  readonly fit?: CaptureFit;
  readonly presentIdentities?: readonly PresentIdentity[];
}

const CONTENT_FIT_MAX_ROUNDS = 4;

type ScrollMeasurement = {
  readonly documentDeficit: number;
  // [index in document.querySelectorAll("*"), overflow px] per scrolling container.
  readonly containers: readonly (readonly [number, number])[];
};

// Runs in the browser: the document's vertical overflow plus that of every
// visible scrolling container. Serialized into the page, so it may not reference
// module scope. A 1px container deficit is sub-pixel rounding, not content: an
// `overflow-x-auto` table wrapper computes overflow-y to `auto` as well and
// reported scrollHeight one pixel above clientHeight in solon at 1280px, so
// growth never converged.
function scrollDeficit(): ScrollMeasurement {
  const elements = [...document.querySelectorAll("*")];
  const containers = elements.flatMap((el, index): [number, number][] => {
    const style = getComputedStyle(el);
    const overflow = el.scrollHeight - el.clientHeight;
    const scrolls = style.overflowY === "auto" || style.overflowY === "scroll";
    if (!scrolls || overflow <= 1) return [];
    const isVisible = el.getClientRects().length > 0 && style.visibility !== "hidden";
    return isVisible ? [[index, overflow]] : [];
  });
  return {
    documentDeficit: Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
    containers,
  };
}

// Growing the viewport re-flows flex-1 regions under an h-svh shell, which can
// reveal more content, hence rounds. A container whose overflow is unchanged
// after a growth round (a textarea, a fixed-height log pane, a max-h list) does
// not depend on the viewport, so it is ignored from then on instead of
// inflating the viewport until the round budget runs out; this costs one
// wasted growth step. A deficit left after the last round throws instead of
// writing a silently cropped screenshot.
async function growViewportToContent(page: Page, name: string, width: number): Promise<void> {
  const ignored = new Set<number>();
  let previous = new Map<number, number>();
  for (let round = 0; ; round++) {
    const measurement = await page.evaluate(scrollDeficit);
    for (const [index, deficit] of measurement.containers) {
      if (previous.get(index) === deficit) ignored.add(index);
    }
    previous = new Map(measurement.containers);
    const deficit = Math.max(
      measurement.documentDeficit,
      ...measurement.containers.filter(([index]) => !ignored.has(index)).map(([, d]) => d),
    );
    // skip: everything fits, no further growth needed
    if (deficit === 0) return;
    if (round === CONTENT_FIT_MAX_ROUNDS) {
      throw new Error(
        `captureScreenshot(${name}): viewport growth did not converge after ${CONTENT_FIT_MAX_ROUNDS} rounds, ${deficit}px still overflow`,
      );
    }
    const height = page.viewportSize()?.height ?? 0;
    await page.setViewportSize({ width, height: height + deficit });
  }
}

// Inline mid-flow screenshot for a single point in an existing e2e/real-provider
// spec (solon's `shot(page, id)`, offlot's inline docs/screenshots/e2e/* writes) —
// reuses the runner's settle logic and reduced-motion default, and is a no-op
// when SCREENSHOT_DIR is unset so a plain e2e run never writes into the repo.
// Limitation: without an earlier trackInFlightRequests(page) the tracker attaches
// on the first call, so requests already running then are invisible to it; that
// first call only waits for network idle (best effort, skipped on timeout for
// pages with a never-ending stream). Register the tracker before navigating, or
// `await expect(...)` the loaded state after a click.
export async function captureScreenshot(
  page: Page,
  name: string,
  opts: CaptureScreenshotOptions = {},
): Promise<void> {
  const dir = process.env[SCREENSHOT_DIR_ENV];
  // skip: a plain e2e run without SCREENSHOT_DIR must not write screenshots.
  if (dir === undefined || dir === "") return;
  const fit = opts.fit ?? "viewport";
  const identities = opts.presentIdentities ?? [];
  assertPresentableMappings(identities);
  await page.emulateMedia({ reducedMotion: opts.reducedMotion ?? DEFAULT_REDUCED_MOTION });
  const alreadyTracked = inFlightTrackersByPage.has(page);
  const tracker = trackInFlightRequests(page);
  if (!alreadyTracked) await waitForNetworkIdleBestEffort(page);
  await waitForSettledPage(page, tracker);
  const path = `${dir}/${name}.png`;
  mkdirSync(dirname(path), { recursive: true });
  // Before the content fit too: a presented value of another length can change the overflow.
  await presentIdentitiesOnPage(page, identities);
  try {
    if (fit === "content") await captureGrownToContent(page, name, path, identities);
    else await page.screenshot({ path, animations: "disabled", fullPage: fit === "fullPage" });
  } finally {
    await restoreIdentitiesOnPage(page, identities);
  }
}

async function captureGrownToContent(
  page: Page,
  name: string,
  path: string,
  identities: readonly PresentIdentity[],
): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error(`captureScreenshot(${name}): fit "content" needs a page with a viewport`);
  }
  try {
    await growViewportToContent(page, name, viewport.width);
    await presentIdentitiesOnPage(page, identities);
    await page.screenshot({ path, animations: "disabled" });
  } finally {
    // Later assertions in the same test must run against the original window.
    await page.setViewportSize(viewport);
  }
}
