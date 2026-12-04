// Tab bar for screens that share one nav row (reparent `mergeInto`): the row
// stays one entry in the sidebar, the page offers the whole group as tabs.

import { isUiAccessGranted } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useMemo, useRef } from "react";
import type { NavNode } from "../../headless/index.ts";
import { resolveNavigation } from "../../headless/index.ts";
import type { AppSchema, FeatureSchema } from "../../index.ts";
import { lastSegment, toAppSchema, useNav, useTranslation } from "../../index.ts";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs.tsx";
import {
  buildNavRegistrySliceForApp,
  buildScreenAccessMap,
  navLabel,
  nodeShowsScreen,
} from "./nav-tree.tsx";

export type NavGroupTab = { readonly screenId: string; readonly label: string };

function findMergedRow(nodes: readonly NavNode[], screenId: string): NavNode | undefined {
  for (const node of nodes) {
    if ((node.mergedScreens?.length ?? 0) > 0 && nodeShowsScreen(node, screenId)) return node;
    const inner = findMergedRow(node.children, screenId);
    if (inner !== undefined) return inner;
  }
  return undefined;
}

// Target row first, then the merged screens by `order`; undefined when the screen belongs to no
// merged row or only one tab would remain. Labels are untranslated nav labels.
export function navGroupTabs(
  app: AppSchema,
  screenId: string,
  user?: { readonly id: string; readonly roles: readonly string[] },
  allowedNavQns?: ReadonlySet<string>,
): readonly NavGroupTab[] | undefined {
  const tree = resolveNavigation({
    source: buildNavRegistrySliceForApp(app, allowedNavQns),
    ...(user !== undefined && { user }),
  });
  const row = findMergedRow(tree, screenId);
  if (row === undefined) return undefined;
  const screenAccess = buildScreenAccessMap(app);
  const merged = [...(row.mergedScreens ?? [])]
    .filter((m) => isUiAccessGranted(m.access ?? screenAccess.get(m.screen), user?.roles))
    .sort((a, b) => a.order - b.order);
  const tabs: NavGroupTab[] = [
    ...(row.screen !== undefined ? [{ screenId: lastSegment(row.screen), label: row.label }] : []),
    ...merged.map((m) => ({ screenId: lastSegment(m.screen), label: m.label })),
  ];
  return tabs.length > 1 ? tabs : undefined;
}

export function NavGroupTabs({
  schema,
  user,
  allowedNavQns,
}: {
  readonly schema: AppSchema | FeatureSchema;
  readonly user?: { readonly id: string; readonly roles: readonly string[] };
  readonly allowedNavQns?: ReadonlySet<string>;
}): ReactNode {
  const app = useMemo(() => toAppSchema(schema), [schema]);
  const nav = useNav();
  const t = useTranslation();
  const activeScreenId = nav.route?.screenId;
  const workspaceId = nav.route?.workspaceId;
  // Radix activates a tab on mousedown and again on focus, both before the route re-renders;
  // the second call starts from the same route and is dropped.
  const pendingNavigation = useRef<{ readonly from: string; readonly to: string } | undefined>(
    undefined,
  );
  const tabs = useMemo(
    () =>
      activeScreenId === undefined
        ? undefined
        : navGroupTabs(app, activeScreenId, user, allowedNavQns),
    [app, activeScreenId, user, allowedNavQns],
  );
  if (tabs === undefined || activeScreenId === undefined) return null;
  return (
    <Tabs
      value={activeScreenId}
      onValueChange={(screenId) => {
        const pending = pendingNavigation.current;
        if (screenId === activeScreenId) return;
        if (pending?.from === activeScreenId && pending.to === screenId) return;
        pendingNavigation.current = { from: activeScreenId, to: screenId };
        nav.navigate({ ...(workspaceId !== undefined && { workspaceId }), screenId });
      }}
      data-testid="nav-group-tabs"
      className="px-4 pt-3"
    >
      <TabsList variant="line">
        {tabs.map((tab) => (
          <TabsTrigger key={tab.screenId} value={tab.screenId}>
            {navLabel(t, tab.label)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
