import { type ReactNode, useMemo, useState } from "react";
import { Platform } from "react-native";
import type { AppSchema } from "../app/feature-schema.ts";
import { buildNavRegistrySliceForApp } from "../app/nav-registry-slice.ts";
import { screenTitleKey } from "../app/shell-breadcrumb.ts";
import {
  allowedNavQnsFor,
  filterByAccess,
  resolveActiveWorkspaceId,
} from "../app/workspace-access.ts";
import { type NavNode, resolveNavigation } from "../headless/index.ts";
import { lastSegment, useTranslation } from "../index.ts";
import { GapFooter } from "./gap-footer.tsx";
import { HomeList, type WorkspaceChoice } from "./native-home.tsx";
import { ScreenEntry } from "./native-screen-entry.tsx";
import type { NativeAppUser } from "./native-session.ts";
import { collectScreenIcons } from "./nav-icons.ts";
import { NativeNavigation } from "./navigation.tsx";
import { NativePushOpener } from "./push.tsx";
import { ScreenIconContext } from "./screen-icon-context.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { SheetChromeContext } from "./sheet-chrome-context.ts";
import { HOME_SCREEN_ID } from "./shell-shared.ts";
import { SheetStackHost, SystemHeaderSheet } from "./system-sheet.tsx";

function collectScreenLabels(nodes: readonly NavNode[], into: Map<string, string>): void {
  for (const node of nodes) {
    if (node.screen !== undefined) into.set(lastSegment(node.screen), node.label);
    collectScreenLabels(node.children, into);
  }
}

// A screen outside the menu (an action form opened from a row) has no nav label; its own title key names it.
function screenTitle(
  screenId: string,
  labels: ReadonlyMap<string, string>,
  t: (key: string) => string,
): string {
  const label = labels.get(screenId);
  if (label !== undefined) return t(label);
  const key = screenTitleKey(screenId);
  const title = t(key);
  return title === key ? screenId : title;
}

function isActionFormScreen(app: AppSchema, screenId: string): boolean {
  return app.features.some((feature) =>
    feature.screens.some((screen) => screen.id === screenId && screen.type === "actionForm"),
  );
}

// One declared workspace is no choice: the nav stays unfiltered, as before workspaces existed here.
function declaresWorkspaceChoice(app: AppSchema): boolean {
  return (app.workspaces?.length ?? 0) > 1;
}

function useWorkspaceNavigation(
  app: AppSchema,
  user: NativeAppUser,
): { readonly nodes: readonly NavNode[]; readonly choice: WorkspaceChoice | undefined } {
  const visible = useMemo(() => filterByAccess(app.workspaces ?? [], user.roles), [app, user]);
  const [chosenId, setChosenId] = useState<string | undefined>(undefined);
  const activeId = resolveActiveWorkspaceId(visible, chosenId, undefined);
  const nodes = useMemo(() => {
    const active = visible.find((workspace) => workspace.definition.id === activeId);
    return resolveNavigation({
      source: buildNavRegistrySliceForApp(
        app,
        declaresWorkspaceChoice(app) ? allowedNavQnsFor(app, active) : undefined,
      ),
      user,
    });
  }, [app, user, visible, activeId]);
  const choice =
    visible.length > 1 ? { workspaces: visible, activeId, onSelect: setChosenId } : undefined;
  return { nodes, choice };
}

export function NativeShell({
  app,
  user,
  showGaps,
  appName,
  onSignOut,
}: {
  readonly app: AppSchema;
  readonly user: NativeAppUser;
  readonly showGaps: boolean;
  /** The large title of the start page. */
  readonly appName?: string | undefined;
  readonly onSignOut: () => void;
}): ReactNode {
  const t = useTranslation();
  const { nodes, choice } = useWorkspaceNavigation(app, user);
  const labels = useMemo(() => {
    const byScreen = new Map<string, string>();
    collectScreenLabels(nodes, byScreen);
    return byScreen;
  }, [nodes]);
  const icons = useMemo(() => collectScreenIcons(nodes), [nodes]);
  return (
    <SheetChromeContext value={Platform.OS === "ios" ? SystemHeaderSheet : undefined}>
      <SheetStackHost>
        <NativeNavigation
          initialRoute={{ screenId: HOME_SCREEN_ID }}
          features={app.features}
          titleFor={(route) =>
            route.screenId === HOME_SCREEN_ID
              ? (appName ?? t("kumiko.native.menu"))
              : screenTitle(route.screenId, labels, t)
          }
          largeTitleFor={(route) => route.screenId === HOME_SCREEN_ID}
          presentationFor={(route) => (isActionFormScreen(app, route.screenId) ? "sheet" : "card")}
          renderScreen={(route) =>
            route.screenId === HOME_SCREEN_ID ? (
              <HomeList nodes={nodes} workspaceChoice={choice} onSignOut={onSignOut} />
            ) : (
              <ScreenTitleContext value={screenTitle(route.screenId, labels, t)}>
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
      </SheetStackHost>
    </SheetChromeContext>
  );
}
