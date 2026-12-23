import { DESKTOP_VIEWPORT } from "./constants";

export const VIEWPORT_IDS = ["desktop", "tablet", "mobile"] as const;
export type ViewportId = (typeof VIEWPORT_IDS)[number];
const SCREENSHOT_DESKTOP_WIDTH_ENV = "SCREENSHOT_DESKTOP_WIDTH";

// Design reviews at a narrower desktop (e.g. 1440) set SCREENSHOT_DESKTOP_WIDTH;
// the height stays DESKTOP_VIEWPORT's. Throws on junk instead of silently
// falling back to 1920 and producing screenshots at the wrong width.
export function resolveDesktopViewport(rawWidth: string | undefined): {
  readonly width: number;
  readonly height: number;
} {
  if (rawWidth === undefined || rawWidth.trim() === "") return DESKTOP_VIEWPORT;
  const width = Number(rawWidth);
  if (!Number.isInteger(width) || width <= 0) {
    throw new Error(
      `${SCREENSHOT_DESKTOP_WIDTH_ENV}="${rawWidth}" is not a positive integer pixel width.`,
    );
  }
  return { width, height: DESKTOP_VIEWPORT.height };
}

export function resolveViewports(): Record<
  ViewportId,
  { readonly width: number; readonly height: number }
> {
  return {
    desktop: resolveDesktopViewport(process.env[SCREENSHOT_DESKTOP_WIDTH_ENV]),
    // Landscape: portrait tablet shots collapsed two-column layouts into the mobile stack.
    tablet: { width: 1112, height: 834 },
    mobile: { width: 390, height: 844 },
  };
}

// Narrow the axis from env (CSV) or take the default. Filters instead of
// casting: a typo in the env var (e.g. SCREENSHOT_VIEWPORTS=typo) would
// otherwise either crash at runtime (page.setViewportSize(undefined)) or,
// worse, silently produce wrong screenshots (applyTheme with an unknown
// theme value just toggles nothing).
export function axis<T extends string>(env: string | undefined, all: readonly T[]): readonly T[] {
  const picked = env
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!picked || picked.length === 0) return all;
  // ponytail: filter-instead-of-cast — unknown values are silently ignored
  const known = new Set<string>(all);
  const matched = picked.filter((p): p is T => known.has(p));
  if (matched.length === 0) {
    throw new Error(
      `axis(): env filter "${env}" matched none of [${all.join(", ")}] — 0 registered tests.`,
    );
  }
  return matched;
}

// App locale codes ("en"/"de") -> BCP47 tags for Playwright's browser-context
// `locale` option, pinning JS-side Intl/navigator.language regardless of the
// host's own locale — without it, a screenshot regen on a non-en-US host bakes
// in the host's Intl-driven formatting regardless of SCREENSHOT_LOCALES.
const DEFAULT_LOCALE_TAGS: Readonly<Record<string, string>> = { en: "en-US", de: "de-DE" };

// Intl.Locale.maximize() derives a region for a bare language code (es -> es-ES)
// the same way DEFAULT_LOCALE_TAGS was hand-picked for en/de — apps with a
// locale that needs a different region (e.g. a Swiss "de" build) pass their
// own `localeTags` instead of relying on the derived default.
function deriveLocaleTag(locale: string): string | undefined {
  try {
    const parsed = new Intl.Locale(locale);
    if (parsed.region !== undefined) return parsed.toString();
    const region = parsed.maximize().region;
    return region === undefined ? undefined : `${parsed.language}-${region}`;
  } catch {
    return undefined;
  }
}

export function resolveLocaleTag(
  locale: string,
  localeTags: Readonly<Record<string, string>> | undefined,
): string {
  const tag = localeTags?.[locale] ?? DEFAULT_LOCALE_TAGS[locale] ?? deriveLocaleTag(locale);
  if (tag === undefined) {
    throw new Error(
      `runMatrix(): no BCP47 tag for locale "${locale}" — pass it in opts.localeTags`,
    );
  }
  return tag;
}

export interface ThemeScreenshotDigest<T extends string> {
  readonly viewport: string;
  readonly theme: T;
  readonly hash: string;
}

// Catches a renamed CSS class or an overridden theme provider that leaves every
// theme rendering identically — MIN_BYTES alone can't (a valid PNG is a valid
// PNG regardless of which theme produced it). Keyed by viewport so a failure
// names the exact viewport and colliding theme pair, not just the scenario.
export function findIdenticalThemeScreenshots<T extends string>(
  digests: readonly ThemeScreenshotDigest<T>[],
): string[] {
  const seenByViewport = new Map<string, Map<string, T>>();
  const violations: string[] = [];
  for (const { viewport, theme, hash } of digests) {
    const seenHashes = seenByViewport.get(viewport) ?? new Map<string, T>();
    seenByViewport.set(viewport, seenHashes);
    const collidingTheme = seenHashes.get(hash);
    if (collidingTheme === undefined) seenHashes.set(hash, theme);
    else {
      violations.push(
        `viewport "${viewport}": themes "${collidingTheme}" and "${theme}" produced byte-identical screenshots`,
      );
    }
  }
  return violations;
}

export interface MatrixProjectInfo {
  readonly name: string;
  readonly isMobile: boolean;
}

export type MatrixViewportPlan =
  | { readonly mode: "device"; readonly viewports: readonly [ViewportId] }
  // A device project whose name is NOT a ViewportId (e.g. offlot's "phone",
  // devices["iPhone 13"]) writes under its own <baseDir>/<projectName>/ subtree
  // instead of the shared matrix directory, so it never collides with the
  // desktop pass's own "mobile" viewport file for the same scenario.
  | {
      readonly mode: "namedDevice";
      readonly viewports: readonly [ViewportId];
      readonly outputPrefix: string;
    }
  | { readonly mode: "desktop"; readonly viewports: readonly ViewportId[] }
  | { readonly mode: "skip"; readonly reason: string };

function isViewportId(name: string): name is ViewportId {
  return VIEWPORT_IDS.some((id) => id === name);
}

// A device project (name === a ViewportId, use.isMobile === true) already
// renders at its emulated device size, so setViewportSize would destroy that
// emulation — it captures exactly its own viewport instead of looping. Every
// other project runs the desktop pass, skipping ids a device project already
// covers so the same image isn't produced twice.
export function resolveMatrixViewports(
  projectName: string,
  isMobileProject: boolean,
  projects: readonly MatrixProjectInfo[],
  allowedViewports: readonly ViewportId[],
): MatrixViewportPlan {
  if (isMobileProject && isViewportId(projectName)) {
    if (!allowedViewports.includes(projectName)) {
      return {
        mode: "skip",
        reason: `SCREENSHOT_VIEWPORTS excludes device project "${projectName}"`,
      };
    }
    return { mode: "device", viewports: [projectName] };
  }
  if (isMobileProject) {
    return { mode: "namedDevice", viewports: ["mobile"], outputPrefix: projectName };
  }
  const deviceProjectIds = new Set(
    projects.filter((p) => p.isMobile && isViewportId(p.name)).map((p) => p.name),
  );
  const viewports = allowedViewports.filter((id) => !deviceProjectIds.has(id));
  if (viewports.length === 0) {
    return {
      mode: "skip",
      reason: `no viewports left for project "${projectName}": SCREENSHOT_VIEWPORTS [${allowedViewports.join(", ")}] all covered by device projects`,
    };
  }
  return { mode: "desktop", viewports };
}
