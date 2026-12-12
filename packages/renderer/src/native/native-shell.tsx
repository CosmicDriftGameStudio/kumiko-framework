import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import type { AppSchema } from "../app/feature-schema.ts";
import type { NavRoute } from "../app/nav.tsx";
import { buildNavRegistrySliceForApp } from "../app/nav-registry-slice.ts";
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
import { GapFooter } from "./gap-footer.tsx";
import { withoutHiddenScreens } from "./hidden-screens.ts";
import { homeDashboardOf, startEntryOf } from "./home-groups.ts";
import { HomeDashboardContext } from "./home-screen-context.ts";
import { useIsWideLayout } from "./layout-helpers.tsx";
import { HomeList } from "./native-home.tsx";
import { ScreenEntry } from "./native-screen-entry.tsx";
import type { NativeAppUser } from "./native-session.ts";
import { collectScreenIcons } from "./nav-icons.ts";
import { NativeNavigation, routeOf } from "./navigation.tsx";
import {
  detailStackOfNarrow,
  narrowStackOfDetail,
  type StackRoute,
  stackOfRoute,
  topScreenOf,
} from "./navigation-stack.ts";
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
import { SheetStackHost, SystemHeaderSheet } from "./system-sheet.tsx";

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

function useWorkspaceNavigation(
  app: AppSchema,
  user: NativeAppUser,
): {
  readonly nodes: readonly NavNode[];
  readonly choice: WorkspaceChoice | undefined;
  /** Undefined when the app declares no workspaces, so web addresses carry none. */
  readonly activeWorkspaceId: string | undefined;
} {
  const visible = useMemo(() => filterByAccess(app.workspaces ?? [], user.roles), [app, user]);
  const [chosenId, setChosenId] = useState<string | undefined>(undefined);
  const activeId = resolveActiveWorkspaceId(visible, chosenId, undefined);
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

// The key is fixed per pick so the page's route memory is findable before the navigation reports its first change.
function detailStackOf(selection: SplitSelection): readonly StackRoute[] {
  return selection.stack ?? stackOfRoute(`detail-${selection.serial}`, selection.route);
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
  readonly accountActions?: SignInAccountActions;
  readonly serverUrl?: string;
  readonly onSignOut: () => void;
  readonly onPasswordChanged?: () => void;
}): ReactNode {
  const t = useTranslation();
  const { nodes, choice, activeWorkspaceId } = useWorkspaceNavigation(app, user);
  // Titles and icons come from all nodes: a hidden screen opened by link keeps its menu name.
  const menuNodes = useMemo(
    () => withoutHiddenScreens(nodes, hiddenScreens),
    [nodes, hiddenScreens],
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
  const stackRef = useRef<readonly StackRoute[] | undefined>(undefined);
  const [narrowStack, setNarrowStack] = useState<readonly StackRoute[] | undefined>(undefined);
  const select = useCallback(
    (route: NavRoute) => {
      setTopScreenId(undefined);
      stackRef.current = undefined;
      routeMemory.prune(new Set());
      setPicked((previous) => ({ route, serial: (previous?.serial ?? 0) + 1 }));
    },
    [routeMemory],
  );
  // An empty menu leaves nothing to select, so it keeps the plain start page.
  const selection: SplitSelection | undefined =
    picked ??
    (startEntry === undefined
      ? undefined
      : { route: { screenId: lastSegment(startEntry.screen) }, serial: 0 });
  const splitActive = wide && selection !== undefined;
  const [wasSplit, setWasSplit] = useState(splitActive);
  if (wasSplit !== splitActive) {
    // The window changed layout: the other layout continues where this one stood instead of starting over.
    setWasSplit(splitActive);
    if (selection !== undefined && splitActive) {
      const detail =
        stackRef.current === undefined ? undefined : detailStackOfNarrow(stackRef.current);
      const first = detail?.[0];
      stackRef.current = detail;
      setNarrowStack(undefined);
      setTopScreenId(detail === undefined ? undefined : topScreenOf(detail)?.screenId);
      setPicked({
        route: first?.name === "screen" ? routeOf(first.params) : selection.route,
        serial: selection.serial + 1,
        ...(detail !== undefined && { stack: detail }),
      });
    } else {
      const detail = stackRef.current ?? (selection === undefined ? [] : detailStackOf(selection));
      const carried = narrowStackOfDetail(detail);
      stackRef.current = carried;
      setNarrowStack(carried);
    }
  }
  const title = appName ?? t("kumiko.native.menu");
  const { Split, SplitInset } = useSystemControls();
  const onStackChange = useCallback(
    (stack: readonly StackRoute[]) => {
      stackRef.current = stack;
      routeMemory.prune(new Set(stack.map((route) => route.key)));
      const top = topScreenOf(stack);
      if (splitActive && top !== undefined) setTopScreenId(top.screenId);
    },
    [routeMemory, splitActive],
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
      onStackChange={onStackChange}
      {...(wide && Split !== undefined && SplitInset !== undefined && { ScreenFrame: SplitInset })}
      features={app.features}
      titleFor={(route) =>
        route.screenId === HOME_SCREEN_ID ? title : accountOrScreenTitle(route, labels, t)
      }
      largeTitleFor={(route) => route.screenId === HOME_SCREEN_ID}
      presentationFor={(route) => presentationOf(isActionFormScreen(app, route.screenId))}
      renderScreen={(route) =>
        route.screenId === HOME_SCREEN_ID ? (
          <HomeList nodes={menuNodes} features={app.features} homeDashboard={homeDashboard} />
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
              {selection !== undefined && splitActive ? (
                <SplitShell
                  features={app.features}
                  nodes={menuNodes}
                  homeDashboard={homeDashboard}
                  title={title}
                  selection={selection}
                  markedScreenId={
                    topScreenId !== undefined && labels.has(topScreenId)
                      ? topScreenId
                      : selection.route.screenId
                  }
                  onSelect={select}
                  renderDetail={(route, stack) =>
                    navigationOf(route, stack ?? detailStackOf(selection))
                  }
                />
              ) : (
                navigationOf({ screenId: HOME_SCREEN_ID }, narrowStack)
              )}
            </SheetStackHost>
          </HomeDashboardContext>
        </ActiveWorkspaceContext>
      </AccountContext>
    </SheetChromeContext>
  );
}
