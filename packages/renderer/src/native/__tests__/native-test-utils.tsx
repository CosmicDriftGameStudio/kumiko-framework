import { afterEach, beforeEach, jest } from "bun:test";
import { act, fireEvent, type RenderResult } from "@testing-library/react";
import type { ContextType, ReactElement, ReactNode } from "react";
import type { NavApi } from "../../app/nav.tsx";
import type { PageVisibilityState } from "../../context/page-visibility-context.tsx";
import type { Dispatcher, DispatcherError, QueryResult } from "../../headless/index.ts";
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
import { createMockDispatcher, render, screen } from "../../web/__tests__/test-utils.tsx";
import type { HeaderSpec } from "../header-bridge.ts";
import type { NativeTheme } from "../palette.ts";
import type { ScreenHeaderControl } from "../screen-header.ts";
import { returnSubscriptionOf } from "../screen-return.ts";
import type {
  NativeSystemControls,
  SystemMenuAction,
  SystemSwipeAction,
} from "../system-controls.ts";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { createNativePrimitives } = await import("../primitives.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { StaleNoticeProvider } = await import("../stale-notice-provider.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { SheetChromeContext } = await import("../sheet-chrome-context.ts");
const { NativeThemeProvider } = await import("../theme.tsx");

export function setPlatform(os: string): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}

/** Every test of the enclosing file or describe runs on this system. */
export function onPlatform(os: "ios" | "android"): void {
  let before: string;
  beforeEach(() => {
    before = Platform.OS;
    setPlatform(os);
  });
  afterEach(() => setPlatform(before));
}

/** react-native-web reads the size from the visual viewport, again on every resize event. */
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

// Pressable's own hold delay is 500 ms.
const PRESS_HOLD_MS = 550;

export function longPress(testId: string): void {
  const target = screen.getByTestId(testId);
  jest.useFakeTimers();
  try {
    fireEvent.mouseDown(target);
    act(() => void jest.advanceTimersByTime(PRESS_HOLD_MS));
  } finally {
    jest.useRealTimers();
  }
  fireEvent.mouseUp(target);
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

/** A page of the navigator: `emit("blur")` covers it, `emit("focus")` brings it back. */
export function fakeFocus() {
  const listeners = new Map<string, () => void>();
  const onReturn = returnSubscriptionOf({
    addListener: (event: "focus" | "blur", listener: () => void) => {
      listeners.set(event, listener);
      return () => listeners.delete(event);
    },
  });
  return { onReturn, emit: (event: "focus" | "blur") => listeners.get(event)?.() };
}

/** What `header: recordedHeader()` collects; the last spec is the one on screen. */
export function recordedHeader(): ScreenHeaderControl & { readonly specs: HeaderSpec[] } {
  const specs: HeaderSpec[] = [];
  return { specs, setSpec: (spec) => void specs.push(spec), enableLargeTitle: () => {} };
}

const failed = (code: string, httpStatus: number, i18nKey: string): DispatcherError => ({
  code,
  httpStatus,
  i18nKey,
  message: code,
});
export const NETWORK_ERROR = failed("network_error", 0, "dispatcher.errors.network");
export const SERVER_ERROR = failed("boom", 500, "errors.internal");
export const FORBIDDEN_ERROR = failed("forbidden", 403, "errors.forbidden");

/** Every query gets the network's current answer: `data` first, then the failure a test names. */
export function networkAnswering(data: unknown) {
  let answer: QueryResult<unknown> = { isSuccess: true, data };
  const asked: string[] = [];
  const ask = (query: string) => {
    asked.push(query);
    return answer;
  };
  return {
    /** The queries asked so far; empty it to see only the next ones. */
    asked,
    dispatcher: createMockDispatcher({
      query: async (query: string) => ask(query),
      queryBatch: async (queries) => queries.map(({ type }) => ask(type)),
    }),
    fail: (error: DispatcherError) => {
      answer = { isSuccess: false, error };
    },
    succeed: (next: unknown) => {
      answer = { isSuccess: true, data: next };
    },
  };
}

/** Whether the app is in front; `set("hidden")` sends it to the background, `comeBack` returns to the screen. */
export function switchableVisibility() {
  let state: PageVisibilityState = "visible";
  const listeners = new Set<() => void>();
  const returns = new Set<() => void>();
  return {
    onReturn: (reload: () => void) => {
      returns.add(reload);
      return () => void returns.delete(reload);
    },
    comeBack: () => {
      for (const reload of [...returns]) reload();
    },
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set: (next: PageVisibilityState) => {
      state = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

export type NativeProviders = {
  readonly controls?: NativeSystemControls;
  readonly header?: ScreenHeaderControl;
  readonly nav?: Partial<NavApi>;
  readonly dispatcher?: Dispatcher;
  /** The app keeps this many old answers and says so on the page that shows one. */
  readonly retainedAnswers?: number;
  readonly theme?: NativeTheme;
  /** What a sheet opens in instead of the Modal of React Native. */
  readonly sheetChrome?: ContextType<typeof SheetChromeContext>;
  /** App texts; the framework's own texts stay available behind them. */
  readonly translations?: TranslationsByLocale;
  readonly appFeatures?: readonly FeatureSchema[];
  /** Draws with the native building blocks where the code under test asks for primitives. */
  readonly nativePrimitives?: true;
};

/** Puts only the named providers around `ui`; everything left out stays absent. */
export function withNative(ui: ReactNode, providers: NativeProviders): ReactElement {
  const { controls, header, nav, dispatcher, theme, translations, appFeatures } = providers;
  const { sheetChrome } = providers;
  let tree = <>{ui}</>;
  if (header) tree = <ScreenHeaderContext value={header}>{tree}</ScreenHeaderContext>;
  if (sheetChrome) tree = <SheetChromeContext value={sheetChrome}>{tree}</SheetChromeContext>;
  if (controls) tree = <SystemControlsContext value={controls}>{tree}</SystemControlsContext>;
  if (providers.nativePrimitives) {
    tree = <PrimitivesProvider value={createNativePrimitives()}>{tree}</PrimitivesProvider>;
  }
  if (theme) tree = <NativeThemeProvider theme={theme}>{tree}</NativeThemeProvider>;
  if (dispatcher && providers.retainedAnswers) {
    tree = (
      <DispatcherProvider dispatcher={dispatcher} retainedAnswers={providers.retainedAnswers}>
        <StaleNoticeProvider>{tree}</StaleNoticeProvider>
      </DispatcherProvider>
    );
  } else if (dispatcher) {
    tree = <DispatcherProvider dispatcher={dispatcher}>{tree}</DispatcherProvider>;
  }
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

/** Renders inside the web test defaults plus the named providers; `update` keeps the same ones. */
export function renderNative(
  ui: ReactNode,
  providers: NativeProviders = {},
): RenderResult & { readonly update: (next: ReactNode) => void } {
  const view = render(withNative(ui, providers));
  return { ...view, update: (next) => view.rerender(withNative(next, providers)) };
}
