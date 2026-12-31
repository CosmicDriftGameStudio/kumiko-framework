import {
  type ComponentType,
  createContext,
  type ErrorInfo,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  buildNavProviderMaps,
  firstOpenScreenQn,
  hasRowClickTarget,
  mergeByKey,
  mergeContentEditors,
  mergeContentPreviews,
  resolveRootScreenQn,
  type ScreenDef,
  warnMissingCustomScreens,
} from "../../app/app-boot.ts";
import { NavOverrideProvider } from "../../app/nav.tsx";
import {
  findEditScreenForEntity,
  findOwnerFeature,
  rowTargetScreenIdFor,
} from "../../app/screen-lookup.ts";
import { TextFileSaverProvider } from "../../app/text-file-saver-context.tsx";
import { PageVisibilityProvider } from "../../context/page-visibility-context.tsx";
import { rendererWarn } from "../../dev-console.ts";
import type {
  Dispatcher,
  ListRowViewModel,
  LocaleResolver,
  Translate,
} from "../../headless/index.ts";
import {
  AppFeaturesProvider,
  type AppSchema,
  BasePathProvider,
  ClientActionsProvider,
  ColumnRenderersProvider,
  ContentEditorsProvider,
  ContentPreviewsProvider,
  CustomScreensProvider,
  createFreshSignInChannel,
  createSessionEndedSignal,
  DashboardBodyProvider,
  DispatcherProvider,
  type DraftStorage,
  DraftStorageProvider,
  ErrorBoundary,
  ExtensionSectionsProvider,
  type FeatureSchema,
  type FormWidth,
  type FreshSignInChannel,
  FreshSignInChannelProvider,
  HomeScreenProvider,
  hasDetailScreen,
  KumikoScreen,
  kumikoDefaultTranslations,
  LeaveGuardDialog,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  type NavApi,
  NavProvider,
  navigateWithReturnTo,
  PrimitivesProvider,
  type PrimitivesRegistry,
  type QualifiedContentCollection,
  qualifyScreenId,
  type ReturnHost,
  ScreenCodeLoadError,
  ScreenMissingState,
  type SessionEndedSignal,
  SessionEndedSignalProvider,
  TimelineBodyProvider,
  TokensProvider,
  toAppSchema,
  translationsByLocaleFromKeys,
  useBasePath,
  useNav,
  usePrimitives,
  useTranslation,
  withFreshSignInRetry,
  withOwnWriteMemory,
  withSessionEndedDetection,
} from "../../index.ts";
import { createLiveDispatcher } from "../../live/index.ts";
import { lastSegment } from "../layout/nav-tree.tsx";
import { ScreenFocus } from "../layout/screen-focus.tsx";
import { downloadUrlAsFile } from "../lib/download-url.ts";
import { saveCsvTextAsFile, saveTextAsFile } from "../lib/save-text-file.ts";
import { clearFileMetaCache } from "../primitives/file-thumbnail.tsx";
import { defaultPrimitives, ScreenWidthProvider } from "../primitives/index.tsx";
import { ToastProvider } from "../primitives/toast.tsx";
import { PwaSupport } from "../pwa/pwa-support.tsx";
import { createEventSourceLiveEvents } from "../sse/live-events.ts";
import { useBrowserTokensApi } from "../tokens.ts";
import { UpdateChecker } from "../version/update-checker.tsx";
import { AppSchemaFetchBoot } from "./app-schema-boot.tsx";
import { createBrowserLocaleResolver } from "./browser-locale.ts";
import { createClientErrorReporter } from "./client-error-reporter.ts";
import {
  type ClientFeatureDefinition,
  featureTranslationBundles,
  stackWrappers,
} from "./client-plugin.tsx";
import { WebDashboardBody } from "./dashboard-body.tsx";
import { DocumentLangSync } from "./document-lang-sync.tsx";
import { createDocumentVisibilityStore } from "./document-visibility.ts";
import { createBrowserDraftStorage } from "./draft-storage.ts";
import { ListStateStoreBoot } from "./list-state-store-boot.tsx";
import { useBrowserNavApi } from "./nav.tsx";
import { NavProvidersProvider } from "./nav-providers-context.tsx";
import { OfflineBanner } from "./offline-banner.tsx";
import { type ResolverComponent, ResolversProvider } from "./resolvers-context.tsx";
import { RootErrorFallback } from "./root-error-fallback.tsx";
import { ScreenErrorFallback } from "./screen-error-fallback.tsx";
import { WebTimelineBody } from "./timeline-body.tsx";
import { ToastActionNotifier } from "./toast-action-notifier.tsx";

const documentVisibility = createDocumentVisibilityStore();
const EMPTY_FEATURES: readonly FeatureSchema[] = [];
const EMPTY_COLLECTIONS: readonly QualifiedContentCollection[] = [];

// Web bootstrap. Mounts the complete Kumiko render stack in the browser:
// tokens (class-based light/dark via <html>), primitives (HTML),
// navigation (window.history), live events (EventSource), and the dispatcher
// (live HTTP). The URL is the source of truth for the current screen.
//
// Typical client.ts:
//
//   createKumikoApp({ schema: clientSchema });

export type BoundaryErrorContext = {
  readonly errorId: string;
  /** Qualified name of the screen whose boundary caught the error; absent for the root boundary. */
  readonly screen?: string;
};

export type BoundaryErrorHandler = (
  error: Error,
  info: ErrorInfo,
  context: BoundaryErrorContext,
) => void;

const BoundaryErrorHandlerContext = createContext<BoundaryErrorHandler | undefined>(undefined);

export type CreateKumikoAppOptions = {
  /** Called when the screen or root error boundary catches an error, after it
   *  was logged with console.error — attach telemetry here. */
  readonly onError?: BoundaryErrorHandler;
  /** POST caught render errors and unhandled window errors to `/api/client-errors`
   *  (default true). A custom `onError` still runs in addition. */
  readonly reportClientErrors?: boolean;
  /** App schema. Accepts AppSchema (multi-feature) or the legacy
   *  FeatureSchema (single-feature) — toAppSchema() normalizes internally.
   *
   *  Optional. Resolution order: this option, then
   *  `window.__KUMIKO_SCHEMA__` (only for explicit/custom builds, e.g. e2e
   *  fixtures that bake it into the page themselves — the dev-server no
   *  longer injects it), then a client-side fetch to the authenticated
   *  `GET /api/schema` once the clientFeature gates (e.g. an auth gate)
   *  have let rendering through. Without an explicit
   *  schema, mounting shows a loading/unauthorized/error state until the
   *  fetch resolves instead of throwing at boot. */
  readonly schema?: AppSchema | FeatureSchema;
  /** Changes the schema for the web app only, once per load, before the shell and the
   *  screens see it: swap a dashboard for a web component while native apps keep the
   *  server's screen. Not a permission check, the server still decides who may read what. */
  readonly adaptSchema?: (schema: AppSchema) => AppSchema;
  readonly rootId?: string;
  readonly dispatcher?: Dispatcher;
  /** URL of the authenticated schema endpoint, fetched when no `schema` is
   *  given. Default `/api/schema` (same origin). Set an absolute URL when the
   *  API lives on another origin than the SPA (e.g. a `baseUrl` on
   *  `createLiveDispatcher`); a cross-origin URL is fetched with
   *  `credentials: "include"`. */
  readonly schemaUrl?: string;
  /** RenderEdit's create-mode draftId storage — where a
   *  same-tab reload finds which of several parallel create-sessions on a
   *  screen to resume. Default: `createBrowserDraftStorage()`
   *  (sessionStorage-backed). Apps that don't want any client-side draftId
   *  persistence can pass a no-op impl; RenderEdit still resolves via its
   *  `form-draft:query:list` mount-time fallback either way. */
  readonly draftStorage?: DraftStorage;
  readonly screenQn?: string;
  readonly translate?: Translate;
  /** Row-click fallback for entities with no declared `detailFor` screen
   *  — a `detailFor` screen always wins over this option. */
  readonly onRowClick?: (row: ListRowViewModel, entityName: string) => void;
  /** App shell. Receives the resolved `schema` as a prop so AppShell
   *  components can pass it through to WorkspaceShell/DefaultAppShell
   *  without importing the schema themselves or accessing window globals. */
  readonly shell?: (props: {
    readonly children: ReactNode;
    readonly schema: AppSchema;
  }) => ReactNode;
  readonly primitives?: Partial<PrimitivesRegistry>;
  /** Client extensions supplied by features. Each element provides a
   *  provider and gates; see ClientFeatureDefinition. Example:
   *  `clientFeatures: [emailPasswordClient()]` for session and login. */
  readonly clientFeatures?: readonly ClientFeatureDefinition[];
  /** App-level LocaleResolver. Typically an adapter around i18next
   *  or a custom store. If unset, the static default is used
   *  (`locale: "en"`, `translate: key → key`); plugin translations then
   *  serve as fallbacks. */
  readonly locale?: LocaleResolver;
  /** Navigation adapter — a React hook that returns a NavApi instance
   *  (route + navigate + hrefFor). Default: `useBrowserNavApi`, which uses
   *  window.history as the source of truth. To integrate another router
   *  (TanStack Router, Expo Linking on mobile, or a memory router in tests),
   *  provide your own hook here.
   *
   *  The hook is called ONCE in the component tree (see `BrowserNavBoot`),
   *  so it must follow the React Rules of Hooks — `useSyncExternalStore` on
   *  the underlying router state is the usual pattern.
   *
   *  When the schema declares workspaces, the adapter is called with
   *  `{ hasWorkspaces: true }`; the default hook uses this to change the URL
   *  pattern to `/<workspace>/<screen>[/<entityId>]`. Custom adapters may
   *  ignore this option if their router handles it differently. `features` is
   *  `app.features`; the default hook needs it for resolveTarget()
   *  (ObjectTarget → ScreenTarget). Adapters that never receive an
   *  ObjectTarget may ignore it. */
  readonly navAdapter?: (options?: {
    readonly hasWorkspaces?: boolean;
    readonly features?: readonly FeatureSchema[];
  }) => NavApi;
  /** URL prefix the app is mounted under (for example "/admin"). The default nav adapter reads
   *  and writes URLs relative to it, and the auth gates and pages, which sit outside the
   *  NavProvider, use it to match and build their paths. A custom `navAdapter` handles its own
   *  prefix. */
  readonly basePath?: string;
  /** App-wide default width for form/detail screens that don't set their
   *  own `layout.width`. Default "4xl" (unchanged behavior) — a
   *  consumer app that wants e.g. bundled-feature screens to match its own
   *  full-width lists passes `screenWidth: "full"` once here instead of
   *  forking every screen it doesn't own. Per-screen `layout.width` always
   *  wins over this default. */
  readonly screenWidth?: FormWidth;
};

// Reads a schema an app baked into the page itself (e.g. an e2e fixture) —
// nothing in this repo sets this global anymore now that HTML never carries
// an injected schema. Guarded for SSR/node even though this only runs in
// the browser today; harmless under jsdom either way.
function readInjectedSchema(): AppSchema | FeatureSchema | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { __KUMIKO_SCHEMA__?: AppSchema | FeatureSchema };
  return w.__KUMIKO_SCHEMA__;
}

type NavAdapter = NonNullable<CreateKumikoAppOptions["navAdapter"]>;

type KumikoAppRootProps = {
  readonly options: CreateKumikoAppOptions;
  readonly initialApp: AppSchema | undefined;
  readonly clientFeatures: readonly ClientFeatureDefinition[];
  readonly extensions: ReturnType<typeof collectClientExtensions>;
  readonly dispatcher: Dispatcher;
  readonly sessionEndedSignal: SessionEndedSignal;
  readonly freshSignInChannel: FreshSignInChannel;
  readonly draftStorage: DraftStorage;
  readonly primitives: PrimitivesRegistry;
  readonly liveEvents: LiveEventSubscriber;
  readonly localeResolver: LocaleResolver;
  readonly navAdapter: NavAdapter;
};

// Everything schema-INdependent (dispatcher, providers, gates, merged
// component maps, ...) is built once in createKumikoApp and passed in as
// props; only the schema-dependent slice (fallbackBundles, nav-provider
// derivation, the actual screen tree) lives in this component's own state
// so a schema arriving later (the fetch path) doesn't need a second copy
// of the provider tree.
function KumikoAppRoot(props: KumikoAppRootProps): ReactNode {
  const [app, setApp] = useState<AppSchema | undefined>(props.initialApp);

  // Precedence in fallbackBundles (array order = priority, highest first):
  //   1. clientFeatures.translations / lazyTranslations — app overrides always win, even
  //      against the framework's own labels.
  //   2. schemaTranslations — server-authored r.translations, projected
  //      verbatim by buildAppSchema. Without this bundle, nav/
  //      screen labels only resolve if an app ALSO duplicates them in its
  //      own web/i18n.ts — most bundled features never did, labels then
  //      render as raw i18n keys.
  //   3. kumikoDefaultTranslations — framework defaults, the very last
  //      fallback.
  // biome-ignore lint/correctness/useExhaustiveDependencies: props.clientFeatures is stable for the app instance's lifetime (built once in createKumikoApp)
  const { fallbackBundles, lazyBundles, navMaps } = useMemo(() => {
    const schemaTranslations = translationsByLocaleFromKeys(
      ...(app?.features ?? EMPTY_FEATURES).flatMap((f) =>
        f.translations !== undefined ? [f.translations] : [],
      ),
    );
    const featureTexts = featureTranslationBundles(props.clientFeatures);
    const bundles = [...featureTexts.bundles, schemaTranslations, kumikoDefaultTranslations];
    const collections = app?.features.flatMap((f) => f.contentCollections ?? []);
    return {
      fallbackBundles: bundles,
      lazyBundles: featureTexts.lazyBundles,
      navMaps: buildNavProviderMaps(props.clientFeatures, collections ?? EMPTY_COLLECTIONS),
    };
  }, [app]);

  // Sync path (initialApp given at construction) never resets — that
  // schema was handed in explicitly and stays valid for the app's
  // lifetime. Fetch path resets to undefined on unmount so a future
  // role-aware schema projection never lets a re-login reuse a
  // previous user's cached app.
  const isFetchMode = props.initialApp === undefined;
  const screenNode = (
    <AppSchemaBoundary
      app={app}
      options={props.options}
      navAdapter={props.navAdapter}
      onAppLoaded={(fetched) => {
        const loaded = props.options.adaptSchema?.(fetched) ?? fetched;
        warnMissingCustomScreens(loaded, props.extensions.customScreens);
        setApp(loaded);
      }}
      schemaIsRoleProjected={isFetchMode}
      {...(isFetchMode && { onUnmountResetSchema: () => setApp(undefined) })}
    />
  );

  return (
    <TokensBoot>
      <LocaleProvider
        resolver={props.localeResolver}
        fallbackBundles={fallbackBundles}
        lazyBundles={lazyBundles}
      >
        <DocumentLangSync resolver={props.localeResolver} />
        <PrimitivesProvider value={props.primitives}>
          <ScreenWidthProvider width={props.options.screenWidth}>
            <AppFeaturesProvider features={app?.features ?? EMPTY_FEATURES}>
              <DispatcherProvider dispatcher={props.dispatcher}>
                <PageVisibilityProvider value={documentVisibility}>
                  <DraftStorageProvider value={props.draftStorage}>
                    <LiveEventsProvider value={props.liveEvents}>
                      <DashboardBodyProvider value={WebDashboardBody}>
                        <ClientExtensionProviders extensions={props.extensions} navMaps={navMaps}>
                          <ToastProvider>
                            <ToastActionNotifier>
                              <UpdateChecker />
                              <OfflineBanner />
                              <PwaSupport />
                              <LeaveGuardDialog />
                              <SessionEndedSignalProvider signal={props.sessionEndedSignal}>
                                <FreshSignInChannelProvider channel={props.freshSignInChannel}>
                                  {stackWrappers(
                                    props.extensions.providers,
                                    stackWrappers(
                                      props.extensions.gates,
                                      <TimelineBodyProvider value={WebTimelineBody}>
                                        <ListStateStoreBoot>{screenNode}</ListStateStoreBoot>
                                      </TimelineBodyProvider>,
                                    ),
                                  )}
                                </FreshSignInChannelProvider>
                              </SessionEndedSignalProvider>
                            </ToastActionNotifier>
                          </ToastProvider>
                        </ClientExtensionProviders>
                      </DashboardBodyProvider>
                    </LiveEventsProvider>
                  </DraftStorageProvider>
                </PageVisibilityProvider>
              </DispatcherProvider>
            </AppFeaturesProvider>
          </ScreenWidthProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensBoot>
  );
}

// The component maps and resolvers clientFeatures contribute, each on its own context.
function ClientExtensionProviders({
  extensions,
  navMaps,
  children,
}: {
  readonly extensions: ReturnType<typeof collectClientExtensions>;
  readonly navMaps: ReturnType<typeof buildNavProviderMaps>;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <CustomScreensProvider value={extensions.customScreens}>
      <ColumnRenderersProvider value={extensions.columnRenderers}>
        <ContentEditorsProvider value={extensions.contentEditors}>
          <ContentPreviewsProvider value={extensions.contentPreviews}>
            <ExtensionSectionsProvider value={extensions.extensionSectionComponents}>
              <ClientActionsProvider value={extensions.clientActions}>
                <NavProvidersProvider value={navMaps.navProviders} entities={navMaps.navEntities}>
                  <ResolversProvider resolvers={extensions.resolvers}>{children}</ResolversProvider>
                </NavProvidersProvider>
              </ClientActionsProvider>
            </ExtensionSectionsProvider>
          </ContentPreviewsProvider>
        </ContentEditorsProvider>
      </ColumnRenderersProvider>
    </CustomScreensProvider>
  );
}

// Sits INSIDE the clientFeature gates (e.g. an auth gate) — a gate that
// renders a login placeholder instead of children keeps this component
// (and its schema fetch) from ever mounting until the user is signed in.
function AppSchemaBoundary({
  app,
  options,
  navAdapter,
  onAppLoaded,
  schemaIsRoleProjected,
  onUnmountResetSchema,
}: {
  readonly app: AppSchema | undefined;
  readonly options: CreateKumikoAppOptions;
  readonly navAdapter: NavAdapter;
  readonly onAppLoaded: (app: AppSchema) => void;
  /** true for the fetch path (GET /api/schema, already role-projected
   *  server-side) — the landing fallback then also accepts a
   *  nav-reachable restricted screen instead of only openToAll ones. */
  readonly schemaIsRoleProjected: boolean;
  readonly onUnmountResetSchema?: () => void;
}): ReactNode {
  // Called unconditionally regardless of which branch below actually
  // renders — this component's identity persists across the "no app yet"
  // → "app loaded" transition, so its hooks must run in the same order on
  // every render (Rules of Hooks).
  const t = useTranslation();
  const { Banner } = usePrimitives();

  // Ref, not an effect dependency: onUnmountResetSchema closes over
  // KumikoAppRoot's setApp and would otherwise force this effect to
  // re-run (and re-fire its cleanup) on every render.
  const onUnmountResetSchemaRef = useRef(onUnmountResetSchema);
  onUnmountResetSchemaRef.current = onUnmountResetSchema;

  // A real unmount (the gate withdrawing children, e.g. on logout) resets
  // the schema so the next mount re-fetches instead of reusing this
  // session's — fetch-mode only, see isFetchMode in KumikoAppRoot. The file
  // meta cache is dropped in every mode.
  useEffect(() => {
    return () => {
      clearFileMetaCache();
      onUnmountResetSchemaRef.current?.();
    };
  }, []);

  if (app === undefined) {
    const { schemaUrl } = options;
    return (
      <AppSchemaFetchBoot onLoaded={onAppLoaded} {...(schemaUrl !== undefined && { schemaUrl })} />
    );
  }

  const fallbackQn = resolveRootScreenQn(app.features, options.screenQn, schemaIsRoleProjected);
  if (fallbackQn === undefined) {
    return (
      <Banner variant="error" padded>
        {t("kumiko.app-boot.no-open-screen")}
      </Banner>
    );
  }

  return (
    <BrowserNavBoot
      app={app}
      fallbackQn={fallbackQn}
      useNavApi={navAdapter}
      hasWorkspaces={(app.workspaces?.length ?? 0) > 0}
      options={options}
    />
  );
}

// createKumikoApp mounts BasePathProvider above the NavProvider that calls this hook.
function useBrowserNavApiWithBasePath(navOptions?: Parameters<typeof useBrowserNavApi>[0]): NavApi {
  const basePath = useBasePath();
  return useBrowserNavApi({ ...navOptions, ...(basePath !== "" && { basePath }) });
}

// Feature plugins: providers stack outermost (every gate + screen sees every provider), gates
// stack between the renderer providers and the shell/screen. Array order: first = outermost.
function collectClientExtensions(
  clientFeatures: readonly ClientFeatureDefinition[],
  initialApp: AppSchema | undefined,
) {
  // Custom-screen component map merge: later features override earlier ones
  // on screenId collision (last-wins). Lets an app override a bundled
  // feature's screen with a local component.
  const customScreens: Record<string, ComponentType> = {};
  for (const f of clientFeatures) Object.assign(customScreens, f.components);
  if (initialApp !== undefined) warnMissingCustomScreens(initialApp, customScreens);
  return {
    providers: clientFeatures.flatMap((f) => f.providers ?? []),
    gates: clientFeatures.flatMap((f) => f.gates ?? []),
    customScreens,
    // Same last-wins semantics as customScreens — duplicate keys across features are rarely
    // intentional, so a collision logs once instead of silently overriding a library's entry.
    columnRenderers: mergeByKey(clientFeatures, (f) => f.columnRenderers, "columnRenderer"),
    // RenderEdit resolves the component from the section's `__component` marker.
    extensionSectionComponents: mergeByKey(
      clientFeatures,
      (f) => f.extensionSectionComponents,
      "extensionSectionComponent",
    ),
    clientActions: mergeByKey(clientFeatures, (f) => f.clientActions, "clientAction"),
    contentEditors: mergeContentEditors(clientFeatures),
    contentPreviews: mergeContentPreviews(clientFeatures),
    resolvers: mergeResolvers(clientFeatures),
  };
}

// Editor resolvers, keyed by "featureId:action". Not mergeByKey: this warns on any repeat.
function mergeResolvers(
  clientFeatures: readonly ClientFeatureDefinition[],
): ReadonlyMap<string, ResolverComponent> {
  const resolvers = new Map<string, ResolverComponent>();
  for (const f of clientFeatures) {
    for (const [key, component] of Object.entries(f.resolvers ?? {})) {
      if (resolvers.has(key)) {
        rendererWarn(
          `[kumiko] resolver "${key}" defined by multiple clientFeatures — last definition (from "${f.name}") wins.`,
        );
      }
      resolvers.set(key, component);
    }
  }
  return resolvers;
}

export function createKumikoApp(options: CreateKumikoAppOptions = {}): { readonly root: Root } {
  const rootId = options.rootId ?? "root";
  const container = document.getElementById(rootId);
  if (!container) {
    throw new Error(
      `createKumikoApp: DOM element #${rootId} not found. Make sure your HTML has a matching <div id="${rootId}"></div> before the bundle loads.`,
    );
  }

  // toAppSchema normalizes the FeatureSchema/AppSchema union — from here on
  // every layout only ever sees AppSchema. No schema resolved yet (neither
  // options.schema nor window.__KUMIKO_SCHEMA__) is no longer an error here:
  // KumikoAppRoot/AppSchemaBoundary fetch it from GET /api/schema instead.
  const rawSchema = options.schema ?? readInjectedSchema();
  let initialApp: AppSchema | undefined;
  if (rawSchema !== undefined) {
    const given = toAppSchema(rawSchema);
    initialApp = options.adaptSchema?.(given) ?? given;
    const fallbackQn = options.screenQn ?? firstOpenScreenQn(initialApp.features);
    if (!fallbackQn) {
      throw new Error(
        "createKumikoApp: schema contains no screens accessible without a role restriction. Add at least one entry to `schema.screens` without `access.roles`, or pass `screenQn` explicitly.",
      );
    }
  }

  const sessionEndedSignal = createSessionEndedSignal();
  const freshSignInChannel = createFreshSignInChannel();
  const dispatcher = withOwnWriteMemory(
    withSessionEndedDetection(
      withFreshSignInRetry(options.dispatcher ?? createLiveDispatcher(), freshSignInChannel),
      sessionEndedSignal,
    ),
  );
  const draftStorage = options.draftStorage ?? createBrowserDraftStorage();
  const primitives: PrimitivesRegistry = { ...defaultPrimitives, ...(options.primitives ?? {}) };
  const liveEvents = createEventSourceLiveEvents({
    onSessionEnded: () => sessionEndedSignal.notify(),
  });

  const clientFeatures = options.clientFeatures ?? [];
  const extensions = collectClientExtensions(clientFeatures, initialApp);

  const localeResolver = options.locale ?? createBrowserLocaleResolver();
  const { basePath } = options;
  const navAdapter = options.navAdapter ?? useBrowserNavApiWithBasePath;

  const reporter = options.reportClientErrors === false ? undefined : createClientErrorReporter();
  reporter?.installGlobalHandlers();
  const handleBoundaryError: BoundaryErrorHandler = (error, info, context) => {
    reporter?.report({
      kind: "render",
      error,
      errorId: context.errorId,
      ...(context.screen !== undefined && { screen: context.screen }),
    });
    options.onError?.(error, info, context);
  };

  const root = createRoot(container);
  root.render(
    <ErrorBoundary
      scope="root"
      onError={handleBoundaryError}
      fallback={({ errorId }) => <RootErrorFallback errorId={errorId} />}
    >
      <BoundaryErrorHandlerContext.Provider value={handleBoundaryError}>
        <BasePathProvider basePath={basePath}>
          <TextFileSaverProvider
            saver={saveCsvTextAsFile}
            urlDownloader={downloadUrlAsFile}
            mimeSaver={saveTextAsFile}
          >
            <KumikoAppRoot
              // A copy, so a caller mutating its options object later changes nothing.
              options={{ ...options }}
              initialApp={initialApp}
              clientFeatures={clientFeatures}
              extensions={extensions}
              dispatcher={dispatcher}
              sessionEndedSignal={sessionEndedSignal}
              freshSignInChannel={freshSignInChannel}
              draftStorage={draftStorage}
              primitives={primitives}
              liveEvents={liveEvents}
              localeResolver={localeResolver}
              navAdapter={navAdapter}
            />
          </TextFileSaverProvider>
        </BasePathProvider>
      </BoundaryErrorHandlerContext.Provider>
    </ErrorBoundary>,
  );
  return { root };
}

// TokensBoot uses the browser-backed TokensApi hook (class-based
// dark-toggle) and passes the value through to the shared
// TokensProvider. No own state — the class on <html> is the
// SSoT, useSyncExternalStore in the hook syncs that into React.
function TokensBoot({ children }: { readonly children: ReactNode }): ReactNode {
  const api = useBrowserTokensApi();
  return <TokensProvider value={api}>{children}</TokensProvider>;
}

function BrowserNavBoot({
  app,
  fallbackQn,
  useNavApi,
  hasWorkspaces,
  options,
}: {
  readonly app: AppSchema;
  readonly fallbackQn: string;
  readonly useNavApi: NavAdapter;
  readonly hasWorkspaces: boolean;
  readonly options: CreateKumikoAppOptions;
}): ReactNode {
  const browserNavApi = useNavApi({ hasWorkspaces, features: app.features });
  const fallbackScreenId =
    findOwnerFeature(app.features, fallbackQn) !== undefined ? lastSegment(fallbackQn) : undefined;
  const rootScreenId = hasWorkspaces ? undefined : fallbackScreenId;
  // At "/" RoutedScreen renders fallbackQn; the shell header and nav tree read
  // nav.route, so expose that screen as the effective route.
  const navApi = useMemo<NavApi>(
    () =>
      browserNavApi.route === undefined && rootScreenId !== undefined
        ? { ...browserNavApi, route: { screenId: rootScreenId } }
        : browserNavApi,
    [browserNavApi, rootScreenId],
  );
  const Shell = options.shell;
  // RoutedScreen must see the real route: the synthetic one would send "/" down
  // the short-id branch, which picks the first feature with that screen id.
  // The override keeps the outer handoff slot, so shell-offered initial values reach the form.
  const screen = (
    <NavOverrideProvider value={browserNavApi}>
      <RoutedScreen app={app} fallbackQn={fallbackQn} options={options} />
    </NavOverrideProvider>
  );
  return (
    <NavProvider value={navApi}>
      <HomeScreenProvider homeScreenId={fallbackScreenId}>
        {Shell !== undefined ? <Shell schema={app}>{screen}</Shell> : screen}
      </HomeScreenProvider>
    </NavProvider>
  );
}

function useEffectiveRowClick({
  app,
  activeScreen,
  onRowClick,
  qn,
  entityId,
}: {
  readonly app: AppSchema;
  readonly activeScreen: ScreenDef | undefined;
  readonly onRowClick: CreateKumikoAppOptions["onRowClick"];
  readonly qn: string;
  readonly entityId: string | undefined;
}): CreateKumikoAppOptions["onRowClick"] {
  const nav = useNav();
  return useMemo<CreateKumikoAppOptions["onRowClick"]>(() => {
    if (!hasRowClickTarget(app, activeScreen, onRowClick)) return undefined;
    const handler: NonNullable<CreateKumikoAppOptions["onRowClick"]> = (row, entityName) => {
      // No ReturnHostProvider out here — derive the host from this memo's own qn/entityId.
      const host: ReturnHost = {
        screenId: lastSegment(qn),
        ...(entityId !== undefined && { entityId }),
      };
      // Precedence: detailFor screen, then onRowClick, then the
      // entityEdit-search fallback below. An explicit rowActions
      // rowClick:true already wins over all of this — kumiko-screen.tsx
      // handles it before onRowClick is ever called.
      if (hasDetailScreen(app.features, entityName)) {
        navigateWithReturnTo(nav, { entity: entityName, id: row.id }, host);
        return;
      }
      if (onRowClick !== undefined) {
        onRowClick(row, entityName);
        return;
      }
      // No declared detail screen and no app-wide onRowClick — search for
      // the edit screen for the entity across all features — in a
      // single-feature setup that's the same feature as the active one, in
      // multi-feature the edit could theoretically live in a different
      // feature (one that shares the entity).
      const editScreen = findEditScreenForEntity(app.features, entityName);
      if (editScreen) {
        // editScreen.id is already short form; lastSegment is a no-op
        // safety net here, kept for symmetry with the other call sites.
        navigateWithReturnTo(nav, { screenId: lastSegment(editScreen.id), entityId: row.id }, host);
      }
    };
    return handler;
  }, [app, activeScreen, onRowClick, nav, qn, entityId]);
}

function useCopyLink(): (() => Promise<void> | void) | undefined {
  const nav = useNav();
  // Copy-link action for entityEdit update screens. Builds
  // the absolute permalink URL from the current route + copies it —
  // `navigator`/`window` are allowed here (renderer/web, not a
  // platform-neutral package). No button without entityId (create-mode).
  // Silent-catch on clipboard error (non-secure context) mirrors the
  // existing pattern in pat-tokens-screen.tsx.
  return useMemo<(() => Promise<void> | void) | undefined>(() => {
    const route = nav.route;
    if (route?.entityId === undefined) return undefined;
    return async () => {
      const url = `${window.location.origin}${nav.hrefFor(route)}`;
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        // clipboard blocked (non-secure context) — no fallback UI needed here
      }
    };
  }, [nav]);
}

function RoutedScreen({
  app,
  fallbackQn,
  options,
}: {
  readonly app: AppSchema;
  readonly fallbackQn: string;
  readonly options: CreateKumikoAppOptions;
}): ReactNode {
  const { translate, onRowClick } = options;
  const nav = useNav();
  const onBoundaryError = useContext(BoundaryErrorHandlerContext);

  // nav.route.screenId is the short URL form ("order-list"): the first feature declaring
  // it owns it, else the feature of fallbackQn.
  const { feature, qn, entityId, activeScreen } = useMemo(() => {
    const shortId = nav.route?.screenId;
    const feature =
      app.features.find((f) => f.screens.some((s) => s.id === shortId)) ??
      findOwnerFeature(app.features, fallbackQn);
    let qn = fallbackQn;
    if (shortId !== undefined) {
      qn = feature ? qualifyScreenId(feature.featureName, shortId) : shortId;
    }
    const activeScreen: ScreenDef | undefined = feature?.screens.find(
      (s) => qualifyScreenId(feature.featureName, s.id) === qn,
    );
    return { feature, qn, entityId: nav.route?.entityId, activeScreen };
  }, [nav.route, app, fallbackQn]);

  const allScreens = useMemo(() => app.features.flatMap((f) => f.screens), [app.features]);

  const effectiveOnRowClick = useEffectiveRowClick({ app, activeScreen, onRowClick, qn, entityId });
  // Only a click the framework routes itself has a known target; an app's own handler wins unless a detail page exists.
  const rowTargetScreenId =
    activeScreen?.type === "entityList" &&
    (onRowClick === undefined || hasDetailScreen(app.features, activeScreen.entity))
      ? rowTargetScreenIdFor(app.features, activeScreen.entity)
      : undefined;
  const effectiveOnCopyLink = useCopyLink();

  if (feature === undefined || activeScreen === undefined) {
    return <ScreenMissingState screenQn={nav.route?.screenId ?? qn} />;
  }

  return (
    <ErrorBoundary
      key={`${qn}/${entityId ?? ""}`}
      scope="screen"
      {...(onBoundaryError !== undefined && {
        onError: (error, info, context) => onBoundaryError(error, info, { ...context, screen: qn }),
      })}
      fallback={({ error, errorId, reset }) => (
        <ScreenErrorFallback
          screen={qn}
          error={error}
          errorId={errorId}
          onReset={error instanceof ScreenCodeLoadError ? () => window.location.reload() : reset}
        />
      )}
    >
      <ScreenFocus screen={activeScreen} screens={allScreens}>
        <KumikoScreen
          // Single-feature schema: the feature owning the active screen.
          schema={feature}
          qn={qn}
          {...(translate !== undefined && { translate })}
          {...(entityId !== undefined && { entityId })}
          onRowClick={effectiveOnRowClick}
          {...(rowTargetScreenId !== undefined && { rowTargetScreenId })}
          {...(effectiveOnCopyLink !== undefined && { onCopyLink: effectiveOnCopyLink })}
        />
      </ScreenFocus>
    </ErrorBoundary>
  );
}
