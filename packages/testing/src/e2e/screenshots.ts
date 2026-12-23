import { createHash } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { E2E_TIMEOUT_MS } from "../e2e-timeouts";
import { isRealProviderRun } from "../helpers/real-providers.ts";
import {
  countInFlightDataRequests,
  DEFAULT_REDUCED_MOTION,
  type ReducedMotionOption,
  waitForSettledPage,
} from "./page-settle";
import { pinEnglishLocale } from "./pin-english-locale";
import {
  assertPresentableMappings,
  type PresentIdentity,
  presentIdentitiesOnPage,
} from "./present-identities";
import { requireScreenshotDir } from "./screenshot-dir";
import {
  axis,
  findIdenticalThemeScreenshots,
  resolveLocaleTag,
  resolveMatrixViewports,
  resolveViewports,
  type ThemeScreenshotDigest,
  VIEWPORT_IDS,
  type ViewportId,
} from "./screenshot-matrix-plan";
import { type SeedTenantFixture, test } from "./seeded-tenant-fixture";

// runScreenshots: one image per scenario → $SCREENSHOT_DIR/<name>.png.
// runMatrix: every scenario × locale × theme × viewport in ONE run →
//   $SCREENSHOT_DIR/<name>/<locale>/<theme>/<viewport>.png (feeds the preview switcher).
//
// Both are registrars: call at the spec's module top, do NOT await — otherwise
// they register test() only after Playwright's collection pass (0 tests).
// SCREENSHOT_DIR is read when a registrar runs, never at import time.

const MIN_BYTES = 5 * 1024;

// The two themes every sample app renders out of the box: renderer/web's
// light default and its `.dark` variant. Apps with extra themes (styleguide's
// brand-token override) pass their own pair to runMatrix.
export const DEFAULT_THEMES = ["default-light", "default-dark"] as const;
export type DefaultThemeId = (typeof DEFAULT_THEMES)[number];

export async function applyDefaultTheme(page: Page, theme: DefaultThemeId): Promise<void> {
  await page.evaluate((t) => {
    document.documentElement.classList.toggle("dark", t === "default-dark");
  }, theme);
}

export interface ScenarioFixtures {
  readonly seedTenant: SeedTenantFixture;
  // runMatrix's current locale, for apps whose routes carry the locale in the
  // path (kumiko:locale alone can't change the URL). Undefined in runScreenshots.
  readonly locale?: string;
  // Called from the flow once the identities exist; applies to every capture
  // of the scenario, re-applied after each theme and viewport change.
  readonly presentIdentities: (mappings: readonly PresentIdentity[]) => void;
}

export interface Scenario {
  readonly name: string;
  readonly description?: string;
  readonly url?: string;
  readonly flow?: (page: Page, fixtures: ScenarioFixtures) => Promise<void>;
  readonly waitFor?: string;
  readonly fullPage?: boolean;
  // Playwright's screenshot-only `style`: applied for the capture and removed
  // afterwards, unlike an addStyleTag in beforeCapture that would persist into
  // the next theme × viewport capture.
  readonly captureStyle?: string;
  readonly viewport?: { readonly width: number; readonly height: number };
  // Runs after the viewport is set and the page has settled, right before the
  // screenshot. runMatrix calls this once per theme × viewport combination for
  // the scenario — it must be idempotent (e.g. hide/mask an element) rather
  // than a one-shot action like clicking a dismiss button, which would only
  // succeed on the first capture and time out on every one after.
  readonly beforeCapture?: (page: Page) => Promise<void>;
  // runMatrix only: opt out of the identical-theme-screenshot check for
  // scenarios that legitimately render the same pixels across themes — e.g.
  // a plain server-rendered content page with no client-side theme wiring.
  readonly themeInvariant?: boolean;
}

// Order matters: beforeCapture first (it may hide/mask), identities after, so
// the replaced text is what the screenshot sees. Exported for unit tests.
export async function captureScenario(
  page: Page,
  scenario: Pick<Scenario, "beforeCapture" | "fullPage" | "captureStyle">,
  mappings: readonly PresentIdentity[],
  screenshotOptions: Omit<NonNullable<Parameters<Page["screenshot"]>[0]>, "fullPage" | "style">,
): Promise<Buffer> {
  if (scenario.beforeCapture) await scenario.beforeCapture(page);
  await presentIdentitiesOnPage(page, mappings);
  return page.screenshot({
    ...screenshotOptions,
    fullPage: scenario.fullPage ?? false,
    ...(scenario.captureStyle !== undefined && { style: scenario.captureStyle }),
  });
}

export function scenarioWaitForTimeout(realProviderRun: boolean): number {
  return realProviderRun ? E2E_TIMEOUT_MS.realWait : E2E_TIMEOUT_MS.navigation;
}

// Watches the page's data requests from before the first resize or navigation on.
async function openScenario(
  page: Page,
  s: Scenario,
  fixtures: Pick<ScenarioFixtures, "seedTenant" | "locale">,
  viewport?: Scenario["viewport"],
) {
  const inFlightDataRequests = countInFlightDataRequests(page);
  const mappings: PresentIdentity[] = [];
  const presentIdentities = (added: readonly PresentIdentity[]) => {
    assertPresentableMappings(added);
    mappings.push(...added);
  };
  if (viewport) await page.setViewportSize(viewport);
  if (s.flow) await s.flow(page, { ...fixtures, presentIdentities });
  else if (s.url) await page.goto(s.url);
  else throw new Error(`Scenario "${s.name}" needs either url or flow`);

  if (s.waitFor) {
    // Real-provider scenarios wait on LLM/OCR latency before the page is ready.
    await expect(page.locator(s.waitFor).first()).toBeVisible({
      timeout: scenarioWaitForTimeout(isRealProviderRun()),
    });
  }
  await waitForSettledPage(page, inFlightDataRequests);
  return { inFlightDataRequests, mappings };
}

export interface FlatOptions {
  readonly pinLocale?: boolean;
  // rAF-driven chart tweens etc. are invisible to waitForSettledPage's DOM/scroll
  // fingerprint, so "reduce" is the default — pass "no-preference" to capture motion.
  readonly reducedMotion?: ReducedMotionOption;
}

// Fail at registration time, not mid-run: a url-only scenario with no
// waitFor races the page's own render (screenshot fires before content
// settles); a scenario with neither url nor flow throws inside openScenario
// anyway, but only once Playwright actually runs that test — catching it
// here surfaces every broken scenario in one pass instead of one per run.
export function validateScenarios(scenarios: readonly Scenario[]): void {
  for (const s of scenarios) {
    if (s.flow === undefined && s.url === undefined) {
      throw new Error(`Scenario "${s.name}" needs either url or flow`);
    }
    if (s.flow === undefined && s.waitFor === undefined) {
      throw new Error(
        `Scenario "${s.name}" uses url without waitFor — the screenshot would race the page's ` +
          `own render. Set waitFor to a selector that's only present once the page is ready.`,
      );
    }
  }
}

export function runScreenshots(scenarios: readonly Scenario[], opts: FlatOptions = {}): void {
  validateScenarios(scenarios);
  const outDir = requireScreenshotDir();
  mkdirSync(outDir, { recursive: true });
  // Scoped in its own describe so `test.use` below can't leak the pinned
  // locale into sibling test.describe blocks in the same spec file.
  // biome-ignore lint/correctness/usePlaywrightValidDescribeCallback: test.describe(callback) is Playwright's documented anonymous group; a title would prefix every scenario test name
  test.describe(() => {
    // Browser-context locale for JS-side Intl/navigator.language (e.g. money-input's
    // resolvedLocale) — pinEnglishLocale() only seeds the app's own kumiko:locale.
    // ponytail: native <input type="number"> still formats per the host OS region,
    // unreachable from Playwright (context.locale and --lang both no-op there).
    if (opts.pinLocale) test.use({ locale: "en-US" });
    for (const s of scenarios) {
      test(
        s.description ? `${s.name} — ${s.description}` : s.name,
        async ({ page, seedTenant }) => {
          // reducedMotion isn't a PlaywrightTestOptions fixture (only reachable via test.use({ contextOptions }),
          // which this runner cannot set per scenario), so it's applied per-page like the rest of emulateMedia.
          await page.emulateMedia({ reducedMotion: opts.reducedMotion ?? DEFAULT_REDUCED_MOTION });
          if (opts.pinLocale) await pinEnglishLocale(page);
          const { mappings } = await openScenario(page, s, { seedTenant }, s.viewport);
          const path = `${outDir}/${s.name}.png`;
          // Same as runMatrix: a theme toggle in the flow starts transition-all fades that
          // the settle fingerprint cannot see, so finish them at capture time.
          await captureScenario(page, s, mappings, { path, animations: "disabled" });
          expect.soft(statSync(path).size).toBeGreaterThan(MIN_BYTES);
        },
      );
    }
  });
}

export interface MatrixOptions<T extends string> {
  readonly themes: readonly T[];
  readonly applyTheme: (page: Page, theme: T) => Promise<void>;
  readonly locales?: readonly string[];
  readonly localeTags?: Readonly<Record<string, string>>;
  readonly reducedMotion?: ReducedMotionOption;
}

async function captureThemesAndViewports<T extends string>(
  page: Page,
  s: Scenario,
  opened: Awaited<ReturnType<typeof openScenario>>,
  matrix: {
    readonly themes: readonly T[];
    readonly applyTheme: MatrixOptions<T>["applyTheme"];
    readonly viewports: readonly ViewportId[];
    // Undefined for device projects: setViewportSize would destroy their emulation.
    readonly sizes: ReturnType<typeof resolveViewports> | undefined;
    readonly scenarioDir: string;
  },
): Promise<ThemeScreenshotDigest<T>[]> {
  const digests: ThemeScreenshotDigest<T>[] = [];
  for (const theme of matrix.themes) {
    await matrix.applyTheme(page, theme);
    for (const vp of matrix.viewports) {
      if (matrix.sizes) await page.setViewportSize(matrix.sizes[vp]);
      await waitForSettledPage(page, opened.inFlightDataRequests);
      const dir = `${matrix.scenarioDir}/${theme}`;
      mkdirSync(dir, { recursive: true });
      // animations: "disabled" jumps to end-state at the engine level — immune to CSS specificity, unlike an addStyleTag injection.
      // screenshot() returns the same bytes it writes to `path` — reuse
      // them for both checks instead of a statSync/read-back roundtrip.
      const buffer = await captureScenario(page, s, opened.mappings, {
        path: `${dir}/${vp}.png`,
        animations: "disabled",
      });
      expect.soft(buffer.length).toBeGreaterThan(MIN_BYTES);
      const hash = createHash("sha256").update(buffer).digest("hex");
      digests.push({ viewport: vp, theme, hash });
    }
  }
  return digests;
}

export function runMatrix<T extends string>(
  scenarios: readonly Scenario[],
  opts: MatrixOptions<T>,
): void {
  validateScenarios(scenarios);

  const baseDir = requireScreenshotDir();
  const locales = axis(process.env["SCREENSHOT_LOCALES"], opts.locales ?? ["en", "de"]);
  const themes = axis(process.env["SCREENSHOT_THEMES"], opts.themes);
  const viewports = axis(process.env["SCREENSHOT_VIEWPORTS"], VIEWPORT_IDS);
  const only = process.env["SCREENSHOT_ONLY"];
  const viewportSizes = resolveViewports();

  for (const locale of locales) {
    test.describe(locale, () => {
      // Browser-context locale for JS-side Intl/navigator.language — the
      // kumiko:locale seed below only drives the app's own i18n strings.
      // ponytail: see the runScreenshots() locale comment above.
      const tag = resolveLocaleTag(locale, opts.localeTags);
      test.use({ locale: tag });

      for (const s of scenarios) {
        if (only !== undefined && only !== s.name) continue;
        test(s.name, async ({ page, seedTenant }) => {
          // reducedMotion isn't a PlaywrightTestOptions fixture (only reachable via test.use({ contextOptions }),
          // which this runner cannot set per scenario), so it's applied per-page like the rest of emulateMedia.
          await page.emulateMedia({ reducedMotion: opts.reducedMotion ?? DEFAULT_REDUCED_MOTION });
          const info = test.info();
          const plan = resolveMatrixViewports(
            info.project.name,
            info.project.use.isMobile === true,
            info.config.projects.map((p) => ({ name: p.name, isMobile: p.use.isMobile === true })),
            viewports,
          );
          if (plan.mode === "skip") {
            test.skip(true, plan.reason);
            // skip: test.skip() throws; the return only narrows `plan` for TypeScript.
            return;
          }

          // kumiko:locale drives the boot-time language (before goto); kumiko:theme
          // is cleared so the mode is decided solely by applyTheme.
          await page.addInitScript((lng) => {
            localStorage.setItem("kumiko:locale", lng);
            localStorage.removeItem("kumiko:theme");
          }, locale);
          const opened = await openScenario(page, s, { seedTenant, locale });
          const projectBaseDir =
            plan.mode === "namedDevice" ? `${baseDir}/${plan.outputPrefix}` : baseDir;
          const digests = await captureThemesAndViewports(page, s, opened, {
            themes,
            applyTheme: opts.applyTheme,
            viewports: plan.viewports,
            sizes: plan.mode === "desktop" ? viewportSizes : undefined,
            scenarioDir: `${projectBaseDir}/${s.name}/${locale}`,
          });

          if (!s.themeInvariant) {
            expect
              .soft(
                findIdenticalThemeScreenshots(digests),
                `scenario "${s.name}" (${locale}): theme switch produced no visual difference`,
              )
              .toEqual([]);
          }
        });
      }
    });
  }
}
