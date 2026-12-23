// Test utilities for renderer-web tests. Wraps `render()` with the
// providers that consumer components (RenderEdit, RenderList,
// KumikoScreen) expect at runtime: PrimitivesProvider with the HTML
// defaults, NavProvider with a stub (route=undefined), and
// LiveEventsProvider with a no-op subscriber.
//
// DispatcherProvider is intentionally not included: tests that need one
// mount it themselves, preventing every test from silently using the same
// stub dispatcher. The kumiko-screen tests only need `useNav()` not to
// throw, so a stub is sufficient.
//
// Tests requiring a different setup (for example, custom primitives or real
// browser navigation) build their own wrapper; see nav.test.tsx.

import { afterEach, beforeEach } from "bun:test";
import type { EntityDefinition, ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { render as _render, type RenderOptions, type RenderResult } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { UserRolesProvider } from "../../context/user-roles-context.tsx";
import { type CurrentUser, CurrentUserProvider } from "../../current-user.tsx";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  type DraftStorage,
  ExtensionSectionsProvider,
  type ExtensionSectionsProviderProps,
  type FeatureSchema,
  KumikoScreen,
  type KumikoScreenProps,
  kumikoDefaultTranslations,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
  TokensProvider,
  type TranslationsByLocale,
} from "../../index.ts";
import {
  createMockDispatcher,
  createStubNav,
  type MockDispatcher,
  type MockDispatcherOptions,
} from "../../testing.ts";
import { defaultPrimitives } from "../primitives/index.tsx";
import { defaultTokens } from "../tokens.ts";
import { SidebarProvider } from "../ui/sidebar.tsx";

// jsdom has no ResizeObserver, which cmdk (the Combobox library) requires
// during setup. The stub is sufficient because these tests do not measure
// sizes, only mount lifecycles. Install it as a global side effect on module
// import so every test loading test-utils has it.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

const stubNav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: (target) => {
    if (!("screenId" in target)) return "";
    return target.entityId !== undefined
      ? `/${target.screenId}/${target.entityId}`
      : `/${target.screenId}`;
  },
  searchParams: {},
  setSearchParams: () => {},
};

const stubLiveEvents: LiveEventSubscriber = () => () => {};

// Stub token API for tests. The mode setters are no-ops; tests that exercise
// the theme toggle create their own wrapper.
const stubTokens = {
  tokens: defaultTokens,
  mode: "dark" as const,
  setMode: () => {},
  toggleMode: () => {},
};

const stubResolver = createStaticLocaleResolver();

function DefaultProviders({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <TokensProvider value={stubTokens}>
      <LocaleProvider resolver={stubResolver} fallbackBundles={[kumikoDefaultTranslations]}>
        <PrimitivesProvider value={defaultPrimitives}>
          <NavProvider value={stubNav}>
            <LiveEventsProvider value={stubLiveEvents}>{children}</LiveEventsProvider>
          </NavProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>
  );
}

// DefaultProviders + SidebarProvider. Used only for isolated tests of
// vendored shadcn Sidebar components (NavTree → SidebarMenuButton calls
// useSidebar()). It is not the default because SidebarProvider adds
// TooltipProvider and keydown/matchMedia listeners; wrapping everything
// globally slows down and leaks across single-CPU CI (Banner timeouts).
// Shells provide their own provider.
function SidebarProviders({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <DefaultProviders>
      <SidebarProvider>{children}</SidebarProvider>
    </DefaultProviders>
  );
}

export function render(ui: ReactElement, options?: Omit<RenderOptions, "wrapper">): RenderResult {
  return _render(ui, { wrapper: DefaultProviders, ...options });
}

export function renderWithSidebar(
  ui: ReactElement,
  options?: Omit<RenderOptions, "wrapper">,
): RenderResult {
  return _render(ui, { wrapper: SidebarProviders, ...options });
}

// Nested PrimitivesProvider overrides single primitives for this subtree.
export function renderWithPrimitivesOverride(
  ui: ReactElement,
  primitivesOverride: Partial<typeof defaultPrimitives>,
  options?: Omit<RenderOptions, "wrapper">,
): RenderResult {
  // biome-ignore lint/correctness/noComponentHookFactories: closes over the primitivesOverride parameter; defined once per renderWithPrimitivesOverride() call, never during a render
  function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
    return (
      <DefaultProviders>
        <PrimitivesProvider value={{ ...defaultPrimitives, ...primitivesOverride }}>
          {children}
        </PrimitivesProvider>
      </DefaultProviders>
    );
  }
  return _render(ui, { wrapper: Wrapper, ...options });
}

export type MountScreenOptions = Omit<KumikoScreenProps, "schema" | "qn"> & {
  /** Answer of every query; `query` in `server` takes precedence. */
  readonly data?: unknown;
  readonly server?: MockDispatcherOptions;
  readonly nav?: Partial<NavApi>;
  /** The rest of the feature schema: entities, further screens, translations. */
  readonly feature?: Partial<FeatureSchema>;
  readonly extensions?: ExtensionSectionsProviderProps["value"];
  /** What the app knows of its features, default: only this one. `[]` is a mount outside an app. */
  readonly appFeatures?: readonly FeatureSchema[];
  readonly translations?: TranslationsByLocale;
  readonly roles?: readonly string[] | undefined;
  readonly user?: CurrentUser;
};

/** Mounts one screen of feature `app` with its server, navigation and extension sections. */
export function mountScreen(definition: ScreenDefinition, options: MountScreenOptions = {}) {
  const {
    data = { rows: [], nextCursor: null },
    server,
    nav,
    feature,
    extensions,
    appFeatures,
    translations,
    roles,
    user,
    ...props
  } = options;
  const dispatcher = createMockDispatcher({
    query: async () => ({ isSuccess: true, data }),
    ...server,
  });
  const schema: FeatureSchema = {
    featureName: "app",
    entities: {},
    ...feature,
    screens: [definition, ...(feature?.screens ?? [])],
  };
  const tree = (overrides: Partial<KumikoScreenProps> = {}): ReactElement => (
    <AppFeaturesProvider features={appFeatures ?? [schema]}>
      <NavProvider value={nav === undefined ? stubNav : createStubNav(nav)}>
        <DispatcherProvider dispatcher={dispatcher}>
          <ExtensionSectionsProvider value={extensions ?? {}}>
            <KumikoScreen
              schema={schema}
              qn={`${schema.featureName}:screen:${definition.id}`}
              {...props}
              {...overrides}
            />
          </ExtensionSectionsProvider>
        </DispatcherProvider>
      </NavProvider>
    </AppFeaturesProvider>
  );
  const bundles = [
    ...(translations === undefined ? [] : [translations]),
    kumikoDefaultTranslations,
  ];
  const localized = (overrides?: Partial<KumikoScreenProps>) => (
    <LocaleProvider resolver={stubResolver} fallbackBundles={bundles}>
      <UserRolesProvider roles={roles}>
        <CurrentUserProvider user={user}>{tree(overrides)}</CurrentUserProvider>
      </UserRolesProvider>
    </LocaleProvider>
  );
  const view = render(localized());
  return {
    ...view,
    dispatcher,
    update: (overrides: Partial<KumikoScreenProps>) => view.rerender(localized(overrides)),
  };
}

// ---------------------------------------------------------------------------
// Mock-Dispatcher-Helper
// ---------------------------------------------------------------------------

export {
  createMockDispatcher,
  type MockBatchHandler,
  type MockDispatcher,
  type MockDispatcherOptions,
  type MockQueryHandler,
  type MockStreamHandler,
  type MockWriteHandler,
} from "../../testing.ts";

// Shared fixtures for the KumikoScreen test files (kumiko-screen*.test.tsx).
export const taskEntity = {
  fields: {
    title: { type: "text", required: true },
    count: { type: "number" },
    done: { type: "boolean" },
  },
} as unknown as EntityDefinition;

/** Mock dispatcher whose default `query` returns an empty list page. */
export function makeDispatcher(options: MockDispatcherOptions = {}): MockDispatcher {
  return createMockDispatcher({
    query: () => ({ isSuccess: true, data: { rows: [], nextCursor: null } }),
    ...options,
  });
}

// ---------------------------------------------------------------------------
// Fake-DraftStorage-Helper
// ---------------------------------------------------------------------------

/** In-memory DraftStorage for tests that need RenderEdit's create-mode
 *  draftId to survive a same-tab remount — the same role
 *  `sessionStorage` plays for `createBrowserDraftStorage()` in production.
 *  Fresh Map per call, so tests stay isolated from one another; wrap the
 *  SAME instance around both renders of a "simulated reload" test to prove
 *  persistence across the remount. */
export function createFakeDraftStorage(): DraftStorage {
  const store = new Map<string, string>();
  return {
    getDraftId: (screenId) => store.get(screenId) ?? null,
    setDraftId: (screenId, draftId) => {
      store.set(screenId, draftId);
    },
    clearDraftId: (screenId) => {
      store.delete(screenId);
    },
  };
}

export function setViewportWidth(width: number): void {
  (
    window as unknown as { happyDOM: { setInnerWidth: (n: number) => void } }
  ).happyDOM.setInnerWidth(width);
}

/** Runs `run` at the given viewport width and restores the previous width afterwards. */
export function atViewportWidth(width: number, run: () => void): void {
  const original = window.innerWidth;
  setViewportWidth(width);
  try {
    run();
  } finally {
    setViewportWidth(original);
  }
}

/** Call inside a `describe`: restores the viewport width to its pre-test value after each test. */
export function restoreViewportWidthAfterEach(): void {
  let originalWidth = 0;
  beforeEach(() => {
    originalWidth = window.innerWidth;
  });
  afterEach(() => {
    setViewportWidth(originalWidth);
  });
}

export * from "@testing-library/react";
