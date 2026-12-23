import { afterEach, beforeEach } from "bun:test";
import { act, type RenderResult } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import type { NavApi } from "../../app/nav.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  type TranslationsByLocale,
} from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  NavProvider,
  PrimitivesProvider,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { render } from "../../web/__tests__/test-utils.tsx";
import type { HeaderSpec } from "../header-bridge.ts";
import type { NativeTheme } from "../palette.ts";
import type { ScreenHeaderControl } from "../screen-header.ts";
import type {
  NativeSystemControls,
  SystemMenuAction,
  SystemSwipeAction,
} from "../system-controls.ts";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { createNativePrimitives } = await import("../primitives.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { NativeThemeProvider } = await import("../theme.tsx");

export function setPlatform(os: string): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}

/** Every test of the enclosing file or describe runs on this system; the one before comes back afterwards. */
export function onPlatform(os: "ios" | "android"): void {
  let before: string;
  beforeEach(() => {
    before = Platform.OS;
    setPlatform(os);
  });
  afterEach(() => setPlatform(before));
}

/** react-native-web reads the window size from the visual viewport and re-reads it on a resize event. */
export function setWindowSize(width: number, height = 800): void {
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: { width, height, scale: 1 },
  });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

/** Undoes `setWindowSize` after every test of the enclosing file or describe. */
export function restoreWindowSizeAfterEach(): void {
  const before = Object.getOwnPropertyDescriptor(window, "visualViewport");
  afterEach(() => {
    if (before === undefined) Reflect.deleteProperty(window, "visualViewport");
    else Object.defineProperty(window, "visualViewport", before);
    window.dispatchEvent(new Event("resize"));
  });
}

/** Stands in for the system's swipe row: one button `swipe-<id>` per action, in order. */
export function StandInSwipeRow({
  actions,
  children,
}: {
  readonly actions: readonly SystemSwipeAction[];
  readonly children: ReactNode;
}): ReactNode {
  return (
    <>
      {actions.map(({ id, run }) => (
        <button key={id} type="button" data-testid={`swipe-${id}`} onClick={run}>
          swipe
        </button>
      ))}
      {children}
    </>
  );
}

/** Stands in for the system menu: one button `menu-<id>` per entry, in order. */
export function StandInMenu({
  actions,
  onPick,
  children,
}: {
  readonly actions: readonly SystemMenuAction[];
  readonly onPick: (id: string) => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <>
      {actions.map(({ id, title }) => (
        <button key={id} type="button" data-testid={`menu-${id}`} onClick={() => onPick(id)}>
          {title}
        </button>
      ))}
      {children}
    </>
  );
}

/** What `header: recordedHeader()` collects; the last spec is the one on screen. */
export function recordedHeader(): ScreenHeaderControl & { readonly specs: HeaderSpec[] } {
  const specs: HeaderSpec[] = [];
  return { specs, setSpec: (spec) => void specs.push(spec), enableLargeTitle: () => {} };
}

export type NativeProviders = {
  readonly controls?: NativeSystemControls;
  readonly header?: ScreenHeaderControl;
  readonly nav?: Partial<NavApi>;
  readonly dispatcher?: Dispatcher;
  readonly theme?: NativeTheme;
  /** App texts; the framework's own texts stay available behind them. */
  readonly translations?: TranslationsByLocale;
  readonly appFeatures?: readonly FeatureSchema[];
  /** Draws with the native building blocks where the code under test asks for primitives. */
  readonly nativePrimitives?: true;
};

/** Puts only the named providers around `ui`; everything left out stays absent. */
export function withNative(ui: ReactNode, providers: NativeProviders): ReactElement {
  const { controls, header, nav, dispatcher, theme, translations, appFeatures } = providers;
  let tree = <>{ui}</>;
  if (header) tree = <ScreenHeaderContext value={header}>{tree}</ScreenHeaderContext>;
  if (controls) tree = <SystemControlsContext value={controls}>{tree}</SystemControlsContext>;
  if (providers.nativePrimitives) {
    tree = <PrimitivesProvider value={createNativePrimitives()}>{tree}</PrimitivesProvider>;
  }
  if (theme) tree = <NativeThemeProvider theme={theme}>{tree}</NativeThemeProvider>;
  if (dispatcher) tree = <DispatcherProvider dispatcher={dispatcher}>{tree}</DispatcherProvider>;
  if (nav) tree = <NavProvider value={createStubNav(nav)}>{tree}</NavProvider>;
  if (appFeatures) {
    tree = <AppFeaturesProvider features={appFeatures}>{tree}</AppFeaturesProvider>;
  }
  if (translations) {
    tree = (
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[translations, kumikoDefaultTranslations]}
      >
        {tree}
      </LocaleProvider>
    );
  }
  return tree;
}

/** Renders inside the web test defaults plus the named providers; `update` re-renders in the same ones. */
export function renderNative(
  ui: ReactNode,
  providers: NativeProviders = {},
): RenderResult & { readonly update: (next: ReactNode) => void } {
  const view = render(withNative(ui, providers));
  return { ...view, update: (next) => view.rerender(withNative(next, providers)) };
}
