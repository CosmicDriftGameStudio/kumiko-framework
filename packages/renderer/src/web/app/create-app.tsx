import type { TreeChildrenSubscribe } from "@cosmicdrift/kumiko-framework/engine";
import { isOpenToAllGranted } from "@cosmicdrift/kumiko-framework/ui-types";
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
import { NavOverrideProvider } from "../../app/nav.tsx";
import { TextFileSaverProvider } from "../../app/text-file-saver-context.tsx";
import { PageVisibilityProvider } from "../../context/page-visibility-context.tsx";
import { rendererError, rendererWarn } from "../../dev-console.ts";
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
  type ClientActionHandler,
  ClientActionsProvider,
  type ColumnRendererComponent,
  ColumnRenderersProvider,
  type ContentEditorComponent,
  ContentEditorsProvider,
  type ContentPreviewsMap,
  ContentPreviewsProvider,
  CustomScreensProvider,
  createSessionEndedSignal,
  DashboardBodyProvider,
  DispatcherProvider,
  type DraftStorage,
  DraftStorageProvider,
  ErrorBoundary,
  type ExtensionSectionComponent,
  ExtensionSectionsProvider,
  type FeatureSchema,
  type FormWidth,
  HomeScreenProvider,
  hasDetailScreen,
  KumikoScreen,
  kumikoDefaultTranslations,
  LeaveGuardDialog,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  mergeTranslations,
  type NavApi,
  NavProvider,
  navigateWithReturnTo,
  PrimitivesProvider,
  type PrimitivesRegistry,
  type QualifiedContentCollection,
  qualifyScreenId,
  type ReturnHost,
  ScreenMissingState,
  type SessionEndedSignal,
  SessionEndedSignalProvider,
  TimelineBodyProvider,
  TokensProvider,
  type TranslationsByLocale,
  toAppSchema,
  translationsByLocaleFromKeys,
  useBasePath,
  useNav,
  usePrimitives,
  useTranslation,
  withSessionEndedDetection,
} from "../../index.ts";
import { createLiveDispatcher } from "../../live/index.ts";
import { lastSegment } from "../layout/nav-tree.tsx";
import { ScreenFocus } from "../layout/screen-focus.tsx";
import { downloadUrlAsFile } from "../lib/download-url.ts";
import { saveCsvTextAsFile } from "../lib/save-text-file.ts";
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
import { type ClientFeatureDefinition, stackWrappers } from "./client-plugin.tsx";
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

// Qualifies a navProvider key to its nav QN. Local IDs
// (e.g. "content") are qualified with the feature name as in r.nav;
// already qualified QNs (the app registers navigation for a bundled feature
// and passes the QN as navId, e.g. "publicstatus:nav:content") pass through
// unchanged. This MUST stay consistent with qualifyNavId, otherwise the
// schema-side NavTree node cannot find its provider.
export function qualifyNavProviderKey(feature: string, id: string): string {
  return id.includes(":nav:") ? id : `${feature}:nav:${id}`;
}

// Nav-provider map: a navProvider attaches dynamic children to a specific
// r.nav({provider:true}) node by QN. Local nav IDs are qualified with the
// feature name as in r.nav; already qualified QNs (for cross-feature use,
// e.g. when the app registers navigation for a bundled feature) pass through
// unchanged.
//
// Schema-derived providers (r.contentCollection) run first and hold the weaker
// claim on a QN — an explicitly registered navProvider overrides them without
// comment. Only two EXPLICIT registrations on the same QN are the conflict
// that deserves the warning.
export function buildNavProviderMaps(
  clientFeatures: readonly ClientFeatureDefinition[],
  collections: readonly QualifiedContentCollection[],
): {
  readonly navProviders: ReadonlyMap<string, TreeChildrenSubscribe>;
  readonly navEntities: ReadonlyMap<string, readonly string[]>;
} {
  const navProviders = new Map<string, TreeChildrenSubscribe>();
  const navEntities = new Map<string, readonly string[]>();
  const derivedQns = new Set<string>();
  for (const f of clientFeatures) {
    if (f.navProvidersFromCollections === undefined) continue;
    const derived = f.navProvidersFromCollections(collections);
    for (const [qn, provider] of Object.entries(derived.providers)) {
      navProviders.set(qn, provider);
      derivedQns.add(qn);
    }
    for (const [qn, entities] of Object.entries(derived.entities ?? {})) {
      if (entities.length > 0) navEntities.set(qn, entities);
    }
  }
  for (const f of clientFeatures) {
    for (const [navId, provider] of Object.entries(f.navProviders ?? {})) {
      const qn = qualifyNavProviderKey(f.name, navId);
      if (navProviders.has(qn) && !derivedQns.delete(qn)) {
        rendererWarn(
          `[kumiko] navProvider for "${qn}" defined by multiple clientFeatures — last wins.`,
        );
      }
      navProviders.set(qn, provider);
    }
    for (const [navId, entities] of Object.entries(f.navEntities ?? {})) {
      if (entities.length > 0) navEntities.set(qualifyNavProviderKey(f.name, navId), entities);
    }
  }
  return { navProviders, navEntities };
}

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

// Nav reachability is required, otherwise a dormant `type: "custom"`
// screen a feature only registers for manual app-side placement (e.g.
// auth-mfa's enable screen) can win by declaration order alone, landing
// every app without an explicit `screenQn` on a screen nobody wired a
// component for.
function firstNavReachableScreenQn(
  features: readonly FeatureSchema[],
  acceptsScreen: (screen: ScreenDef) => boolean,
): string | undefined {
  // NavDefinition.screen carries two shapes in practice: most bundled
  // features author it pre-qualified ("tenant:screen:members"), but the
  // config settings-hub generator emits the bare short id. Index both
  // forms so nav-reachability doesn't depend on which convention a given
  // feature happens to use.
  const navScreenQns = new Set<string>();
  for (const f of features) {
    for (const n of f.navs ?? []) {
      if (n.screen === undefined) continue;
      navScreenQns.add(n.screen);
      navScreenQns.add(qualifyScreenId(f.featureName, n.screen));
    }
  }
  for (const feature of features) {
    const screen = feature.screens.find(
      (s) => acceptsScreen(s) && navScreenQns.has(qualifyScreenId(feature.featureName, s.id)),
    );
    if (screen !== undefined) return qualifyScreenId(feature.featureName, screen.id);
  }
  return undefined;
}

// Only screens whose `access` excludes nobody: on an unprojected schema the
// landing is picked without knowing the user's roles, so a role-restricted
// screen would land every non-admin on access-denied.
export function firstOpenScreenQn(features: readonly FeatureSchema[]): string | undefined {
  return firstNavReachableScreenQn(
    features,
    (s) => s.access === undefined || isOpenToAllGranted(s.access),
  );
}

// Landing fallback for a schema that arrived already role-projected by the
// server (fetch mode, GET /api/schema strips screens the caller's roles
// can't see) — a pure SystemAdmin whose only screens are role-restricted
// must still get a landing instead of the "no-open-screen" banner.
// Regular users keep today's
// firstOpenScreenQn landing; only when that yields nothing do we fall back
// to any nav-reachable screen, since the projection already removed
// everything the caller's roles may not see.
export function firstLandingScreenQnForProjectedSchema(
  features: readonly FeatureSchema[],
): string | undefined {
  return firstOpenScreenQn(features) ?? firstNavReachableScreenQn(features, () => true);
}

// The server's role projection may strip an explicitly configured screenQn
// for this caller's roles; the root route then falls back to the first
// reachable landing instead of "Screen not found". An unprojected schema
// keeps the explicit screen as configured.
export function resolveRootScreenQn(
  features: readonly FeatureSchema[],
  explicitScreenQn: string | undefined,
  schemaIsRoleProjected: boolean,
): string | undefined {
  if (explicitScreenQn === undefined) {
    return schemaIsRoleProjected
      ? firstLandingScreenQnForProjectedSchema(features)
      : firstOpenScreenQn(features);
  }
  if (!schemaIsRoleProjected) return explicitScreenQn;
  if (findOwnerFeature(features, explicitScreenQn) !== undefined) return explicitScreenQn;
  return firstLandingScreenQnForProjectedSchema(features);
}

// Last-wins merge for a clientFeature-contributed map (contentEditors,
// columnRenderers, extensionSectionComponents, ...): later features in
// `clientFeatures` override earlier ones on key collision, logging once
// per collision so an accidental override isn't silent.
function mergeByKey<T>(
  clientFeatures: readonly ClientFeatureDefinition[],
  pick: (f: ClientFeatureDefinition) => Record<string, T> | undefined,
  label: string,
): Record<string, T> {
  const merged: Record<string, T> = {};
  for (const f of clientFeatures) {
    const entries = pick(f);
    if (entries === undefined) continue;
    for (const [key, value] of Object.entries(entries)) {
      // The same value registered by two plugins (a shared preview renderer) is no override.
      if (merged[key] !== undefined && merged[key] !== value) {
        rendererWarn(
          `[kumiko] ${label} "${key}" defined by multiple clientFeatures — last definition (from "${f.name}") wins.`,
        );
      }
      merged[key] = value;
    }
  }
  return merged;
}

// Merges the content-editor map — same last-wins semantics as
// columnRenderers. No entry for a contentFormat → useContentEditor falls
// back to the textarea on its own, no warning needed.
export function mergeContentEditors(
  clientFeatures: readonly ClientFeatureDefinition[],
): Record<string, ContentEditorComponent> {
  return mergeByKey(clientFeatures, (f) => f.contentEditors, "contentEditor");
}

// Merges the preview-renderer map; a target without an entry renders through the "text"
// fallback of useContentPreview.
export function mergeContentPreviews(
  clientFeatures: readonly ClientFeatureDefinition[],
): ContentPreviewsMap {
  return mergeByKey(clientFeatures, (f) => f.contentPreviews, "contentPreview");
}

// Fail loud at boot instead of per-URL: a mounted server feature can
// declare a `type: "custom"` screen that's reachable directly by URL
// even without nav placement — without this check, a missing client
// plugin only surfaces as an error placeholder to whoever happens to
// open that URL. Screens flagged `dormant`
// (e.g. user-data-rights privacy-center, auth-mfa's enable screen) are
// registered without a self-owned r.nav on purpose — an app opts in by
// navving them explicitly, so a consumer that hasn't done that yet isn't
// missing anything. Still dev-only: several
// bundled screens that ARE self-navved (e.g. compliance-profiles'
// profile-picker) have real unmounted-client-plugin bugs in existing
// consumer apps today — running this in
// production before those are fixed would just
// spam every affected app's console.
function warnMissingCustomScreens(
  app: AppSchema,
  customScreens: Readonly<Record<string, ComponentType>>,
): void {
  if (typeof process === "undefined" || process.env.NODE_ENV === "production") return;
  const missingCustomScreens = app.features.flatMap((f) =>
    f.screens
      .filter((s) => s.type === "custom" && s.dormant !== true && customScreens[s.id] === undefined)
      .map((s) => `${f.featureName}:${s.id}`),
  );
  if (missingCustomScreens.length > 0) {
    rendererError(
      `[kumiko] ${missingCustomScreens.length} custom screen(s) have no registered component in clientFeatures.components — they render an error placeholder instead of the intended UI: ${missingCustomScreens.join(", ")}. Add the feature's web client plugin to clientFeatures.`,
    );
  }
}

type KumikoAppRootProps = {
  readonly initialApp: AppSchema | undefined;
  readonly schemaUrl?: string;
  readonly screenQn?: string;
  readonly clientFeatures: readonly ClientFeatureDefinition[];
  readonly providers: readonly ComponentType<{ readonly children: ReactNode }>[];
  readonly gates: readonly ComponentType<{ readonly children: ReactNode }>[];
  readonly customScreens: Readonly<Record<string, ComponentType>>;
  readonly columnRenderers: Readonly<Record<string, ColumnRendererComponent>>;
  readonly extensionSectionComponents: Readonly<Record<string, ExtensionSectionComponent>>;
  readonly clientActions: Readonly<Record<string, ClientActionHandler>>;
  readonly contentEditors: Readonly<Record<string, ContentEditorComponent>>;
  readonly contentPreviews: ContentPreviewsMap;
  readonly resolvers: ReadonlyMap<string, ResolverComponent>;
  readonly dispatcher: Dispatcher;
  readonly sessionEndedSignal: SessionEndedSignal;
  readonly draftStorage: DraftStorage;
  readonly primitives: PrimitivesRegistry;
  readonly liveEvents: LiveEventSubscriber;
  readonly localeResolver: LocaleResolver;
  readonly navAdapter: (options?: {
    readonly hasWorkspaces?: boolean;
    readonly features?: readonly FeatureSchema[];
  }) => NavApi;
  readonly screenWidth?: FormWidth;
  readonly translate?: Translate;
  readonly onRowClick?: (row: ListRowViewModel, entityName: string) => void;
  readonly shell?: (props: {
    readonly children: ReactNode;
    readonly schema: AppSchema;
  }) => ReactNode;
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
  //   1. clientFeatures.translations — app overrides always win, even
  //      against the framework's own labels.
  //   2. schemaTranslations — server-authored r.translations, projected
  //      verbatim by buildAppSchema. Without this bundle, nav/
  //      screen labels only resolve if an app ALSO duplicates them in its
  //      own web/i18n.ts — most bundled features never did, labels then
  //      render as raw i18n keys.
  //   3. kumikoDefaultTranslations — framework defaults, the very last
  //      fallback.
  // biome-ignore lint/correctness/useExhaustiveDependencies: props.clientFeatures is stable for the app instance's lifetime (built once in createKumikoApp)
  const { fallbackBundles, navProviders, navEntities } = useMemo(() => {
    const schemaTranslations = (app?.features ?? EMPTY_FEATURES).reduce<TranslationsByLocale>(
      (acc, f) =>
        f.translations ? mergeTranslations(acc, translationsByLocaleFromKeys(f.translations)) : acc,
      {},
    );
    const bundles = [
      ...props.clientFeatures.flatMap((f) =>
        f.translations !== undefined ? [f.translations] : [],
      ),
      schemaTranslations,
      kumikoDefaultTranslations,
    ];
    const { navProviders: providersByQn, navEntities: entitiesByQn } = buildNavProviderMaps(
      props.clientFeatures,
      app?.features.flatMap((f) => f.contentCollections ?? []) ?? EMPTY_COLLECTIONS,
    );
    return { fallbackBundles: bundles, navProviders: providersByQn, navEntities: entitiesByQn };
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
      screenQn={props.screenQn}
      {...(props.schemaUrl !== undefined && { schemaUrl: props.schemaUrl })}
      navAdapter={props.navAdapter}
      onAppLoaded={(loaded) => {
        warnMissingCustomScreens(loaded, props.customScreens);
        setApp(loaded);
      }}
      schemaIsRoleProjected={isFetchMode}
      {...(isFetchMode && { onUnmountResetSchema: () => setApp(undefined) })}
      {...(props.translate !== undefined && { translate: props.translate })}
      {...(props.onRowClick !== undefined && { onRowClick: props.onRowClick })}
      {...(props.shell !== undefined && { shell: props.shell })}
    />
  );

  return (
    <TokensBoot>
      <LocaleProvider resolver={props.localeResolver} fallbackBundles={fallbackBundles}>
        <DocumentLangSync resolver={props.localeResolver} />
        <PrimitivesProvider value={props.primitives}>
          <ScreenWidthProvider width={props.screenWidth}>
            <AppFeaturesProvider features={app?.features ?? EMPTY_FEATURES}>
              <DispatcherProvider dispatcher={props.dispatcher}>
                <PageVisibilityProvider value={documentVisibility}>
                  <DraftStorageProvider value={props.draftStorage}>
                    <LiveEventsProvider value={props.liveEvents}>
                      <DashboardBodyProvider value={WebDashboardBody}>
                        <CustomScreensProvider value={props.customScreens}>
                          <ColumnRenderersProvider value={props.columnRenderers}>
                            <ContentEditorsProvider value={props.contentEditors}>
                              <ContentPreviewsProvider value={props.contentPreviews}>
                                <ExtensionSectionsProvider value={props.extensionSectionComponents}>
                                  <ClientActionsProvider value={props.clientActions}>
                                    <NavProvidersProvider
                                      value={navProviders}
                                      entities={navEntities}
                                    >
                                      <ResolversProvider resolvers={props.resolvers}>
                                        <ToastProvider>
                                          <ToastActionNotifier>
                                            <UpdateChecker />
                                            <OfflineBanner />
                                            <PwaSupport />
                                            <LeaveGuardDialog />
                                            <SessionEndedSignalProvider
                                              signal={props.sessionEndedSignal}
                                            >
                                              {stackWrappers(
                                                props.providers,
                                                stackWrappers(
                                                  props.gates,
                                                  <TimelineBodyProvider value={WebTimelineBody}>
                                                    <ListStateStoreBoot>
                                                      {screenNode}
                                                    </ListStateStoreBoot>
                                                  </TimelineBodyProvider>,
                                                ),
                                              )}
                                            </SessionEndedSignalProvider>
                                          </ToastActionNotifier>
                                        </ToastProvider>
                                      </ResolversProvider>
                                    </NavProvidersProvider>
                                  </ClientActionsProvider>
                                </ExtensionSectionsProvider>
                              </ContentPreviewsProvider>
                            </ContentEditorsProvider>
                          </ColumnRenderersProvider>
                        </CustomScreensProvider>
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

// Sits INSIDE the clientFeature gates (e.g. an auth gate) — a gate that
// renders a login placeholder instead of children keeps this component
// (and its schema fetch) from ever mounting until the user is signed in.
function AppSchemaBoundary({
  app,
  screenQn,
  schemaUrl,
  navAdapter,
  onAppLoaded,
  schemaIsRoleProjected,
  onUnmountResetSchema,
  translate,
  onRowClick,
  shell,
}: {
  readonly app: AppSchema | undefined;
  readonly screenQn?: string;
  readonly schemaUrl?: string;
  readonly navAdapter: (options?: {
    readonly hasWorkspaces?: boolean;
    readonly features?: readonly FeatureSchema[];
  }) => NavApi;
  readonly onAppLoaded: (app: AppSchema) => void;
  /** true for the fetch path (GET /api/schema, already role-projected
   *  server-side) — the landing fallback then also accepts a
   *  nav-reachable restricted screen instead of only openToAll ones. */
  readonly schemaIsRoleProjected: boolean;
  readonly onUnmountResetSchema?: () => void;
  readonly translate?: Translate;
  readonly onRowClick?: (row: ListRowViewModel, entityName: string) => void;
  readonly shell?: (props: {
    readonly children: ReactNode;
    readonly schema: AppSchema;
  }) => ReactNode;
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
    return (
      <AppSchemaFetchBoot onLoaded={onAppLoaded} {...(schemaUrl !== undefined && { schemaUrl })} />
    );
  }

  const fallbackQn = resolveRootScreenQn(app.features, screenQn, schemaIsRoleProjected);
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
      {...(translate !== undefined && { translate })}
      {...(onRowClick !== undefined && { onRowClick })}
      {...(shell !== undefined && { shell })}
    />
  );
}

// createKumikoApp mounts BasePathProvider above the NavProvider that calls this hook.
function useBrowserNavApiWithBasePath(navOptions?: Parameters<typeof useBrowserNavApi>[0]): NavApi {
  const basePath = useBasePath();
  return useBrowserNavApi({ ...navOptions, ...(basePath !== "" && { basePath }) });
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
    initialApp = toAppSchema(rawSchema);
    const fallbackQn = options.screenQn ?? firstOpenScreenQn(initialApp.features);
    if (!fallbackQn) {
      throw new Error(
        "createKumikoApp: schema contains no screens accessible without a role restriction. Add at least one entry to `schema.screens` without `access.roles`, or pass `screenQn` explicitly.",
      );
    }
  }

  const sessionEndedSignal = createSessionEndedSignal();
  const dispatcher = withSessionEndedDetection(
    options.dispatcher ?? createLiveDispatcher(),
    sessionEndedSignal,
  );
  const draftStorage = options.draftStorage ?? createBrowserDraftStorage();
  const primitives: PrimitivesRegistry = { ...defaultPrimitives, ...(options.primitives ?? {}) };
  const liveEvents = createEventSourceLiveEvents({
    onSessionEnded: () => sessionEndedSignal.notify(),
  });

  // Feature plugins: providers stack outermost (every gate + screen sees
  // every provider), gates stack between the renderer providers and the
  // shell/screen. Array order: first element = outermost wrapper.
  const clientFeatures = options.clientFeatures ?? [];
  const providers = clientFeatures.flatMap((f) => f.providers ?? []);
  const gates = clientFeatures.flatMap((f) => f.gates ?? []);
  // Custom-screen component map merge: later features override earlier ones
  // on screenId collision (last-wins). Lets an app override a bundled
  // feature's screen with a local component.
  const customScreens: Record<string, ComponentType> = {};
  for (const f of clientFeatures) {
    if (f.components !== undefined) Object.assign(customScreens, f.components);
  }
  if (initialApp !== undefined) warnMissingCustomScreens(initialApp, customScreens);
  // Column-renderer map, same last-wins semantics as customScreens —
  // duplicate keys across features are rarely intentional, so a
  // collision logs once instead of silently overriding a library's
  // renderer.
  const columnRenderers = mergeByKey(clientFeatures, (f) => f.columnRenderers, "columnRenderer");
  // Extension-section components — same last-wins + warn semantics as
  // columnRenderers. Mounted on ExtensionSectionsProvider; RenderEdit
  // resolves the component from the section's `__component` marker.
  const extensionSectionComponents = mergeByKey(
    clientFeatures,
    (f) => f.extensionSectionComponents,
    "extensionSectionComponent",
  );
  const clientActions = mergeByKey(clientFeatures, (f) => f.clientActions, "clientAction");

  const contentEditors = mergeContentEditors(clientFeatures);
  const contentPreviews = mergeContentPreviews(clientFeatures);

  // Aggregate editor resolvers — keyed by "featureId:action". Same
  // last-wins semantics as columnRenderers. Warns on collision.
  const resolvers = new Map<string, ResolverComponent>();
  for (const f of clientFeatures) {
    if (f.resolvers === undefined) continue;
    for (const [key, component] of Object.entries(f.resolvers)) {
      if (resolvers.has(key)) {
        rendererWarn(
          `[kumiko] resolver "${key}" defined by multiple clientFeatures — last definition (from "${f.name}") wins.`,
        );
      }
      resolvers.set(key, component);
    }
  }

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
          <TextFileSaverProvider saver={saveCsvTextAsFile} urlDownloader={downloadUrlAsFile}>
            <KumikoAppRoot
              initialApp={initialApp}
              screenQn={options.screenQn}
              {...(options.schemaUrl !== undefined && { schemaUrl: options.schemaUrl })}
              clientFeatures={clientFeatures}
              providers={providers}
              gates={gates}
              customScreens={customScreens}
              columnRenderers={columnRenderers}
              extensionSectionComponents={extensionSectionComponents}
              clientActions={clientActions}
              contentEditors={contentEditors}
              contentPreviews={contentPreviews}
              resolvers={resolvers}
              dispatcher={dispatcher}
              sessionEndedSignal={sessionEndedSignal}
              draftStorage={draftStorage}
              primitives={primitives}
              liveEvents={liveEvents}
              localeResolver={localeResolver}
              navAdapter={navAdapter}
              screenWidth={options.screenWidth}
              {...(options.translate !== undefined && { translate: options.translate })}
              {...(options.onRowClick !== undefined && { onRowClick: options.onRowClick })}
              {...(options.shell !== undefined && { shell: options.shell })}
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
  translate,
  onRowClick,
  shell,
}: {
  readonly app: AppSchema;
  readonly fallbackQn: string;
  readonly useNavApi: (options?: {
    readonly hasWorkspaces?: boolean;
    readonly features?: readonly FeatureSchema[];
  }) => NavApi;
  readonly hasWorkspaces: boolean;
  readonly translate?: Translate;
  readonly onRowClick?: (row: ListRowViewModel, entityName: string) => void;
  readonly shell?: (props: {
    readonly children: ReactNode;
    readonly schema: AppSchema;
  }) => ReactNode;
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
  const Shell = shell;
  // RoutedScreen must see the real route: the synthetic one would send "/" down
  // the short-id branch, which picks the first feature with that screen id.
  // The override keeps the outer handoff slot, so shell-offered initial values reach the form.
  const screen = (
    <NavOverrideProvider value={browserNavApi}>
      <RoutedScreen
        app={app}
        fallbackQn={fallbackQn}
        {...(translate !== undefined && { translate })}
        {...(onRowClick !== undefined && { onRowClick })}
      />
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

// Finds the feature that owns a fully qualified ScreenQn.
// Returns undefined if the screen isn't declared in any feature schema —
// KumikoScreen then renders the "Screen not found" banner.
function findOwnerFeature(
  features: readonly FeatureSchema[],
  qn: string,
): FeatureSchema | undefined {
  for (const feature of features) {
    for (const s of feature.screens) {
      if (qualifyScreenId(feature.featureName, s.id) === qn) return feature;
    }
  }
  return undefined;
}

type ScreenDef = FeatureSchema["screens"][number];

type ActiveRoute = {
  readonly feature: FeatureSchema | undefined;
  readonly qn: string;
  readonly entityId: string | undefined;
  readonly activeScreen: ScreenDef | undefined;
};

// Single source for "which entityEdit screen does a row click land on", shared
// by the click handler and hasRowClickTarget so a row never looks clickable
// without a target (or the reverse).
function findEditScreenForEntity(
  features: readonly FeatureSchema[],
  entityName: string,
): ScreenDef | undefined {
  for (const feature of features) {
    const editScreen = feature.screens.find(
      (s) => s.type === "entityEdit" && s.entity === entityName,
    );
    if (editScreen) return editScreen;
  }
  return undefined;
}

// A list screen with no reachable click target (no `detailFor`
// screen for its entity, no app-wide onRowClick, no entityEdit screen)
// must render without the row-click affordance instead of a silent no-op —
// mirrors the precedence effectiveOnRowClick itself resolves at click time.
// Only entityList/projectionList screens ever render RenderList; every other
// screen type never wires onRowClick at all, so it can never have a target.
function hasRowClickTarget(
  app: AppSchema,
  screen: ScreenDef | undefined,
  onRowClick: ((row: ListRowViewModel, entityName: string) => void) | undefined,
): boolean {
  if (screen === undefined) return false;
  if (screen.type !== "entityList" && screen.type !== "projectionList") return false;
  if (onRowClick !== undefined) return true;
  if (screen.type !== "entityList") return false;
  if (hasDetailScreen(app.features, screen.entity)) return true;
  return findEditScreenForEntity(app.features, screen.entity) !== undefined;
}

function RoutedScreen({
  app,
  fallbackQn,
  translate,
  onRowClick,
}: {
  readonly app: AppSchema;
  readonly fallbackQn: string;
  readonly translate?: Translate;
  readonly onRowClick?: (row: ListRowViewModel, entityName: string) => void;
}): ReactNode {
  const nav = useNav();
  const onBoundaryError = useContext(BoundaryErrorHandlerContext);

  // ScreenId from the route is NOT qualified — nav.route.screenId
  // comes from the URL path and is the short form ("order-list"). We
  // need to pin it to the right feature. Strategy: iterate through all
  // features until the matching screen decl turns up. No match →
  // fallback feature (the one from fallbackQn).
  const { feature, qn, entityId, activeScreen } = useMemo<ActiveRoute>(() => {
    if (nav.route === undefined) {
      const ownerFeature = findOwnerFeature(app.features, fallbackQn);
      return {
        feature: ownerFeature,
        qn: fallbackQn,
        entityId: undefined,
        activeScreen: ownerFeature?.screens.find(
          (s) => qualifyScreenId(ownerFeature.featureName, s.id) === fallbackQn,
        ),
      };
    }
    const shortId = nav.route.screenId;
    let matchedFeature: FeatureSchema | undefined;
    for (const f of app.features) {
      if (f.screens.some((s) => s.id === shortId)) {
        matchedFeature = f;
        break;
      }
    }
    const ownerFeature = matchedFeature ?? findOwnerFeature(app.features, fallbackQn);
    const qualifiedQn = ownerFeature ? qualifyScreenId(ownerFeature.featureName, shortId) : shortId;
    return {
      feature: ownerFeature,
      qn: qualifiedQn,
      entityId: nav.route.entityId,
      activeScreen: ownerFeature?.screens.find(
        (s) => qualifyScreenId(ownerFeature.featureName, s.id) === qualifiedQn,
      ),
    };
  }, [nav.route, app, fallbackQn]);

  const allScreens = useMemo(() => app.features.flatMap((f) => f.screens), [app.features]);

  const effectiveOnRowClick = useMemo<
    ((row: ListRowViewModel, entityName: string) => void) | undefined
  >(() => {
    if (!hasRowClickTarget(app, activeScreen, onRowClick)) return undefined;
    return (row, entityName) => {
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
  }, [app, activeScreen, onRowClick, nav, qn, entityId]);

  // Copy-link action for entityEdit update screens. Builds
  // the absolute permalink URL from the current route + copies it —
  // `navigator`/`window` are allowed here (renderer/web, not a
  // platform-neutral package). No button without entityId (create-mode).
  // Silent-catch on clipboard error (non-secure context) mirrors the
  // existing pattern in pat-tokens-screen.tsx.
  const effectiveOnCopyLink = useMemo<(() => Promise<void> | void) | undefined>(() => {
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

  if (feature === undefined || activeScreen === undefined) {
    return <ScreenMissingState screenQn={nav.route?.screenId ?? qn} />;
  }

  // KumikoScreen takes a single-feature schema: the feature owning the active screen.
  const schemaForScreen: FeatureSchema = feature;

  return (
    <ErrorBoundary
      key={`${qn}/${entityId ?? ""}`}
      scope="screen"
      {...(onBoundaryError !== undefined && {
        onError: (error, info, context) => onBoundaryError(error, info, { ...context, screen: qn }),
      })}
      fallback={({ error, errorId, reset }) => (
        <ScreenErrorFallback screen={qn} error={error} errorId={errorId} onReset={reset} />
      )}
    >
      <ScreenFocus screen={activeScreen} screens={allScreens}>
        <KumikoScreen
          schema={schemaForScreen}
          qn={qn}
          {...(translate !== undefined && { translate })}
          {...(entityId !== undefined && { entityId })}
          onRowClick={effectiveOnRowClick}
          {...(effectiveOnCopyLink !== undefined && { onCopyLink: effectiveOnCopyLink })}
        />
      </ScreenFocus>
    </ErrorBoundary>
  );
}
