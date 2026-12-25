import { type ReactNode, useMemo, useState } from "react";
import { Platform } from "react-native";
import type { AppSchema } from "../app/feature-schema.ts";
import type { NavRoute } from "../app/nav.tsx";
import { buildNavRegistrySliceForApp } from "../app/nav-registry-slice.ts";
import { screenTitleKey } from "../app/shell-breadcrumb.ts";
import {
  allowedNavQnsFor,
  filterByAccess,
  resolveActiveWorkspaceId,
} from "../app/workspace-access.ts";
import { createRouteMemoryStore } from "../context/route-memory-context.tsx";
import { type NavNode, resolveNavigation } from "../headless/index.ts";
import { lastSegment, useTranslation } from "../index.ts";
import {
  AccountContext,
  type AccountEntry,
  ActiveWorkspaceContext,
  type WorkspaceChoice,
} from "./account-context.ts";
import { AccountPage } from "./account-page.tsx";
import { AndroidDialogHost } from "./android-dialog.tsx";
import { type AppLink, openableLinks } from "./app-links.tsx";
import { bottomBarConfigOf } from "./bottom-bar-areas.ts";
import { GapFooter } from "./gap-footer.tsx";
import { withoutHiddenScreens } from "./hidden-screens.ts";
import type { HomeCreateEntry } from "./home-create-menu.ts";
import { homeDashboardOf, homeGroupsOf, startEntryOf } from "./home-groups.ts";
import { HomeDashboardContext } from "./home-screen-context.ts";
import { useIsWideLayout } from "./layout-helpers.tsx";
import { HomeList } from "./native-home.tsx";
import { ScreenEntry } from "./native-screen-entry.tsx";
import type { NativeAppUser } from "./native-session.ts";
import { collectScreenIcons } from "./nav-icons.ts";
import { NativeNavigation } from "./navigation.tsx";
import type { StackRoute } from "./navigation-stack.ts";
import { OutboxStatusFrame } from "./outbox/outbox-status.tsx";
import { NativePushOpener } from "./push.tsx";
import { createRowDetailStore } from "./row-detail-store.ts";
import { ScreenIconContext } from "./screen-icon-context.ts";
import { screenTitle } from "./screen-title.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { SheetChromeContext } from "./sheet-chrome-context.ts";
import { presentationOf } from "./shell-presentation.ts";
import { ACCOUNT_SCREEN_ID, HOME_SCREEN_ID } from "./shell-shared.ts";
import type { SignInAccountActions } from "./sign-in-page.tsx";
import { type SplitSelection, SplitShell } from "./split-shell.tsx";
import { useSystemControls } from "./system-controls.ts";
import { isSystemLook } from "./system-look.ts";
import { SheetStackHost, SystemHeaderSheet } from "./system-sheet.tsx";
import { useNativeTheme } from "./theme.tsx";
import { detailStackOf, useLayoutCarriedStack } from "./use-layout-carried-stack.ts";

function collectScreenLabels(nodes: readonly NavNode[], into: Map<string, string>): void {
  for (const node of nodes) {
    if (node.screen !== undefined) into.set(lastSegment(node.screen), node.label);
    collectScreenLabels(node.children, into);
  }
}

function isActionFormScreen(app: AppSchema, screenId: string): boolean {
  return app.features.some((feature) =>
    feature.screens.some((screen) => screen.id === screenId && screen.type === "actionForm"),
  );
}

/** A form that is submitted once: an action form, or an edit form that creates its record. */
function isSubmitFormRoute(app: AppSchema, route: NavRoute): boolean {
  return (
    isActionFormScreen(app, route.screenId) ||
    (route.entityId === undefined &&
      app.features.some((feature) =>
        feature.screens.some(
          (screen) => screen.id === route.screenId && screen.type === "entityEdit",
        ),
      ))
  );
}

/**
 * The system ties a large title to the list it finds when the page appears, so a list page asks for it from the start.
 * In the brand look a list whose own title differs from the menu label keeps that title above its rows and the bar
 * stays small, as in `useNamesScreen` of the data table. A list behind `visibleWhen` may show a stand-in without a
 * scroll area below the bar, so it keeps the small one until its rows are there.
 */
export function opensWithLargeTitle(args: {
  readonly app: AppSchema;
  readonly route: NavRoute;
  readonly systemLook: boolean;
  readonly labels: ReadonlyMap<string, string>;
  readonly t: (key: string) => string;
}): boolean {
  const { app, route, systemLook, labels, t } = args;
  const screenId = lastSegment(route.screenId);
  const isList =
    route.entityId === undefined &&
    app.features.some((feature) =>
      feature.screens.some(
        (screen) =>
          lastSegment(screen.id) === screenId &&
          (screen.type === "entityList" || screen.type === "projectionList") &&
          screen.visibleWhen === undefined,
      ),
    );
  return isList && (systemLook || t(screenTitleKey(screenId)) === screenTitle(route, labels, t));
}

function useWorkspaceNavigation(
  app: AppSchema,
  user: NativeAppUser,
  hiddenScreens: readonly string[] | undefined,
  visibleScreens: readonly string[] | undefined,
): {
  readonly nodes: readonly NavNode[];
  readonly choice: WorkspaceChoice | undefined;
  /** Undefined when the app declares no workspaces, so web addresses carry none. */
  readonly activeWorkspaceId: string | undefined;
} {
  const visible = useMemo(() => {
    const permitted = filterByAccess(app.workspaces ?? [], user.roles);
    // A workspace whose menu the app hides entirely would open onto an empty start page.
    const withMenu = permitted.filter(
      (workspace) =>
        withoutHiddenScreens(
          resolveNavigation({
            source: buildNavRegistrySliceForApp(app, allowedNavQnsFor(app, workspace)),
            user,
          }),
          hiddenScreens,
          visibleScreens,
        ).length > 0,
    );
    return withMenu.length > 0 ? withMenu : permitted;
  }, [app, user, hiddenScreens, visibleScreens]);
  const [chosenId, setChosenId] = useState<string | undefined>(undefined);
  const activeId = resolveActiveWorkspaceId(visible, chosenId);
  const nodes = useMemo(() => {
    const active = visible.find((workspace) => workspace.definition.id === activeId);
    return resolveNavigation({
      source: buildNavRegistrySliceForApp(app, allowedNavQnsFor(app, active)),
      user,
    });
  }, [app, user, visible, activeId]);
  const choice =
    visible.length > 1 ? { workspaces: visible, activeId, onSelect: setChosenId } : undefined;
  const declared = (app.workspaces?.length ?? 0) > 0;
  return { nodes, choice, activeWorkspaceId: declared ? activeId : undefined };
}

function accountOrScreenTitle(
  route: NavRoute,
  labels: ReadonlyMap<string, string>,
  t: (key: string) => string,
): string {
  return route.screenId === ACCOUNT_SCREEN_ID
    ? t("kumiko.native.account")
    : screenTitle(route, labels, t);
}

const NO_ACCOUNT_ENTRIES: readonly AccountEntry[] = [];

export function NativeShell({
  app,
  user,
  showGaps,
  appName,
  accountEntries = NO_ACCOUNT_ENTRIES,
  links,
  appVersion,
  hiddenScreens,
  visibleScreens,
  homeCreateEntries,
  bottomBarScreens,
  accountActions,
  serverUrl,
  onSignOut,
  onPasswordChanged,
}: {
  readonly app: AppSchema;
  readonly user: NativeAppUser;
  readonly showGaps: boolean;
  /** The large title of the start page. */
  readonly appName?: string | undefined;
  /** Screens the account page lists above signing out. */
  readonly accountEntries?: readonly AccountEntry[];
  /** Legal and help pages, a group on the account page above signing out. */
  readonly links?: readonly AppLink[];
  /** A quiet line at the bottom of the account page. */
  readonly appVersion?: string | undefined;
  /** Qualified screen names left out of the menu, search and plus menu. */
  readonly hiddenScreens?: readonly string[];
  /** Allow list of qualified screen names; when set, only these stay in menu, search and plus menu. */
  readonly visibleScreens?: readonly string[];
  /** The start page's plus entries; set, they replace the ones derived from the lists. */
  readonly homeCreateEntries?: readonly HomeCreateEntry[];
  /** Android, narrow layout: short screen ids that get a button in a fixed bottom bar, between the start page and "More". */
  readonly bottomBarScreens?: readonly string[];
  readonly accountActions?: SignInAccountActions;
  readonly serverUrl?: string;
  readonly onSignOut: () => void;
  readonly onPasswordChanged?: () => void;
}): ReactNode {
  const t = useTranslation();
  const { nodes, choice, activeWorkspaceId } = useWorkspaceNavigation(
    app,
    user,
    hiddenScreens,
    visibleScreens,
  );
  // Titles and icons come from all nodes: a hidden screen opened by link keeps its menu name.
  const menuNodes = useMemo(
    () => withoutHiddenScreens(nodes, hiddenScreens, visibleScreens),
    [nodes, hiddenScreens, visibleScreens],
  );
  const account = useMemo(
    () => ({
      user,
      workspaceChoice: choice,
      entries: accountEntries,
      links: openableLinks(links),
      ...(appVersion !== undefined && { appVersion }),
      ...(accountActions !== undefined && { accountActions }),
      ...(serverUrl !== undefined && { serverUrl }),
      onSignOut,
      onPasswordChanged,
    }),
    [
      user,
      choice,
      accountEntries,
      links,
      appVersion,
      accountActions,
      serverUrl,
      onSignOut,
      onPasswordChanged,
    ],
  );
  const labels = useMemo(() => {
    const byScreen = new Map<string, string>();
    collectScreenLabels(nodes, byScreen);
    return byScreen;
  }, [nodes]);
  const icons = useMemo(() => collectScreenIcons(nodes), [nodes]);
  const sidebarScreenIds = useMemo(() => {
    const byScreen = new Map<string, string>();
    collectScreenLabels(menuNodes, byScreen);
    return byScreen;
  }, [menuNodes]);
  const homeDashboard = useMemo(() => homeDashboardOf(menuNodes, app, t), [menuNodes, app, t]);
  const wide = useIsWideLayout();
  const startEntry = useMemo(
    () => startEntryOf(menuNodes, t, homeDashboard),
    [menuNodes, t, homeDashboard],
  );
  const [picked, setPicked] = useState<SplitSelection | undefined>(undefined);
  // The detail stack's top page: a tile or link can land on a page that is itself a menu entry, and the sidebar follows it.
  const [topScreenId, setTopScreenId] = useState<string | undefined>(undefined);
  // Both layouts share these, so a page's records and unsaved input outlive the swap between them.
  const [rowDetails] = useState(createRowDetailStore);
  const [routeMemory] = useState(createRouteMemoryStore);
  // An empty menu leaves nothing to select, so it keeps the plain start page.
  const selection: SplitSelection | undefined =
    picked ??
    (startEntry === undefined
      ? undefined
      : { route: { screenId: lastSegment(startEntry.screen) }, serial: 0 });
  const splitActive = wide && selection !== undefined;
  const title = appName ?? t("kumiko.native.menu");
  const { Split, SplitInset } = useSystemControls();
  const systemLook = isSystemLook(useNativeTheme());
  const { narrowStack, select, onStackChange } = useLayoutCarriedStack({
    routeMemory,
    selection,
    splitActive,
    setPicked,
    setTopScreenId,
  });
  const bottomBar = useMemo(
    () =>
      Platform.OS !== "android" || bottomBarScreens === undefined || splitActive
        ? undefined
        : bottomBarConfigOf(homeGroupsOf(menuNodes, t, ""), bottomBarScreens, {
            screenId: ACCOUNT_SCREEN_ID,
            label: t("kumiko.native.account"),
          }),
    [bottomBarScreens, splitActive, menuNodes, t],
  );
  const navigationOf = (
    initialRoute: NavRoute,
    initialStack?: readonly StackRoute[],
  ): ReactNode => (
    <NativeNavigation
      initialRoute={initialRoute}
      {...(initialStack !== undefined && { initialStack })}
      routeMemory={routeMemory}
      rowDetails={rowDetails}
      bottomBar={bottomBar}
      onStackChange={onStackChange}
      isSidebarTarget={(route) =>
        route.entityId === undefined && sidebarScreenIds.has(route.screenId)
      }
      {...(wide && Split !== undefined && SplitInset !== undefined && { ScreenFrame: SplitInset })}
      features={app.features}
      titleFor={(route) =>
        route.screenId === HOME_SCREEN_ID ? title : accountOrScreenTitle(route, labels, t)
      }
      largeTitleFor={(route) =>
        route.screenId === HOME_SCREEN_ID ||
        opensWithLargeTitle({ app, route, systemLook, labels, t })
      }
      presentationFor={(route) => presentationOf(isActionFormScreen(app, route.screenId))}
      isFormRoute={(route) => isSubmitFormRoute(app, route)}
      renderScreen={(route) =>
        route.screenId === HOME_SCREEN_ID ? (
          <HomeList
            nodes={menuNodes}
            features={app.features}
            homeDashboard={homeDashboard}
            createEntries={homeCreateEntries}
            menuInBar={bottomBar !== undefined}
          />
        ) : route.screenId === ACCOUNT_SCREEN_ID ? (
          <AccountPage />
        ) : (
          <ScreenTitleContext value={screenTitle(route, labels, t)}>
            <ScreenIconContext value={icons.get(route.screenId)}>
              <ScreenEntry app={app} route={route} />
            </ScreenIconContext>
          </ScreenTitleContext>
        )
      }
      renderDetailSection={({ screenId, entityId, sectionId }) => (
        <ScreenEntry
          app={app}
          route={{ screenId, ...(entityId !== undefined && { entityId }) }}
          sectionId={sectionId}
        />
      )}
      footer={
        <>
          <NativePushOpener features={app.features} />
          {showGaps ? <GapFooter /> : null}
        </>
      }
    />
  );
  return (
    <SheetChromeContext value={Platform.OS === "ios" ? SystemHeaderSheet : undefined}>
      <AccountContext value={account}>
        <ActiveWorkspaceContext value={activeWorkspaceId}>
          <HomeDashboardContext
            value={homeDashboard === undefined ? undefined : lastSegment(homeDashboard.screen.id)}
          >
            <SheetStackHost>
              {/* Home and account pages run outside NativeScreenEntry, which has its own host. */}
              {Platform.OS === "android" ? <AndroidDialogHost /> : null}
              <OutboxStatusFrame>
                {selection !== undefined && splitActive ? (
                  <SplitShell
                    features={app.features}
                    nodes={menuNodes}
                    homeDashboard={homeDashboard}
                    homeCreateEntries={homeCreateEntries}
                    title={title}
                    selection={selection}
                    markedScreenId={
                      topScreenId !== undefined && labels.has(topScreenId)
                        ? topScreenId
                        : selection.route.screenId
                    }
                    onSelect={select}
                    renderDetail={(route) => navigationOf(route, detailStackOf(selection))}
                  />
                ) : (
                  navigationOf({ screenId: HOME_SCREEN_ID }, narrowStack)
                )}
              </OutboxStatusFrame>
            </SheetStackHost>
          </HomeDashboardContext>
        </ActiveWorkspaceContext>
      </AccountContext>
    </SheetChromeContext>
  );
}
