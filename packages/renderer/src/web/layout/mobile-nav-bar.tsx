// MobileNavBar: the navigation of a small app as a fixed bar at the bottom of a phone, instead of
// a drawer behind a menu button.

import { Settings } from "lucide-react";
import { type ComponentType, type ReactNode, useMemo } from "react";
import { buildNavRegistrySliceForApp } from "../../app/nav-registry-slice.ts";
import type { NavNode } from "../../headless/index.ts";
import { ADMINISTRATION_NAV_QN, resolveNavigation } from "../../headless/index.ts";
import type { AppSchema, FeatureSchema } from "../../index.ts";
import { lastSegment, toAppSchema, useNav, useTranslation } from "../../index.ts";
import { KumikoLink } from "../app/nav.tsx";
import { cn } from "../lib/cn.ts";
import { useIsBelowSmViewport } from "../primitives/use-narrow-viewport.ts";
import { useSidebar } from "../ui/sidebar.tsx";
import { EMPTY_BADGES, NavBadge, NavBadgesContext } from "./nav-badge.tsx";
import { NAV_ICON_LOOKUP } from "./nav-leading-icon.tsx";
import { nodeShowsScreen, treeContainsScreen, useActiveScreenMarker } from "./nav-tree.tsx";
import { navLabel, screenRoute } from "./nav-tree-actions.tsx";

const MIN_BAR_ENTRIES = 2;
const MAX_BAR_ENTRIES = 5;

type BarNode = {
  readonly node: NavNode;
  // Unset: the entry opens the drawer.
  readonly screen: string | undefined;
  readonly Icon: ComponentType<{ readonly className?: string; readonly "aria-hidden"?: "true" }>;
};

export type BottomBarModel = {
  readonly app: AppSchema;
  readonly tree: readonly NavNode[];
  readonly entries: readonly BarNode[];
  readonly settingsScreenId: string | undefined;
};

// An entry with anything beyond "open this screen" needs the drawer. The Administration group
// becomes one bar entry that opens it, so the own pages keep their place in the bar.
function barNodeOf(node: NavNode): BarNode | undefined {
  if (node.qualifiedName === ADMINISTRATION_NAV_QN) {
    const GroupIcon = NAV_ICON_LOOKUP[node.icon ?? ""];
    return GroupIcon === undefined ? undefined : { node, screen: undefined, Icon: GroupIcon };
  }
  const plain =
    node.children.length === 0 &&
    node.provider !== true &&
    node.target === undefined &&
    node.createAction === undefined &&
    (node.actions?.length ?? 0) === 0;
  const Icon = node.icon === undefined ? undefined : NAV_ICON_LOOKUP[node.icon];
  if (!plain || node.screen === undefined || Icon === undefined) return undefined;
  return { node, screen: node.screen, Icon };
}

/** `undefined` keeps the drawer: not a phone, too many or unfit entries, or the drawer holds more than them. */
export function useBottomBarModel({
  schema,
  user,
  allowedNavQns,
  settingsScreenId,
  drawerHoldsMore,
}: {
  readonly schema: AppSchema | FeatureSchema;
  readonly user: { readonly id: string; readonly roles: readonly string[] } | undefined;
  readonly allowedNavQns?: ReadonlySet<string> | undefined;
  readonly settingsScreenId: string | undefined;
  readonly drawerHoldsMore: boolean;
}): BottomBarModel | undefined {
  const belowSm = useIsBelowSmViewport();
  const app = useMemo(() => toAppSchema(schema), [schema]);
  const tree = useMemo(() => {
    const source = buildNavRegistrySliceForApp(app, allowedNavQns);
    return resolveNavigation({ source, ...(user !== undefined && { user }) });
  }, [app, user, allowedNavQns]);
  if (!belowSm || drawerHoldsMore) return undefined;
  const entries = tree.map(barNodeOf).filter((entry) => entry !== undefined);
  const count = entries.length + (settingsScreenId === undefined ? 0 : 1);
  if (entries.length !== tree.length || count < MIN_BAR_ENTRIES || count > MAX_BAR_ENTRIES) {
    return undefined;
  }
  return { app, tree, entries, settingsScreenId };
}

const ENTRY_CLASS =
  "flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";
const ACTIVE_ENTRY_CLASS = "font-semibold text-foreground";

export function MobileNavBar({
  model,
  navBadges,
  settingsWorkspaceId,
}: {
  readonly model: BottomBarModel;
  readonly navBadges?: ReadonlyMap<string, ReactNode> | undefined;
  readonly settingsWorkspaceId?: string | undefined;
}): ReactNode {
  const t = useTranslation();
  const nav = useNav();
  const { setOpenMobile } = useSidebar();
  const marker = useActiveScreenMarker(model.app, model.tree);
  const { settingsScreenId } = model;
  const onSettings =
    settingsScreenId !== undefined && nav.route?.screenId === lastSegment(settingsScreenId);
  return (
    <NavBadgesContext.Provider value={navBadges ?? EMPTY_BADGES}>
      <nav
        aria-label={t("kumiko.sidebar.title")}
        data-kumiko-layout="mobile-nav-bar"
        className="sticky bottom-0 z-20 flex h-(--kumiko-bottom-nav) shrink-0 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] print:hidden"
      >
        {model.entries.map(({ node, screen, Icon }) => {
          const active =
            marker !== undefined &&
            (screen === undefined
              ? treeContainsScreen(node.children, marker.screenId)
              : nodeShowsScreen(node, marker.screenId));
          const shared = {
            ...(active && { "aria-current": "page" as const }),
            className: cn(ENTRY_CLASS, active && ACTIVE_ENTRY_CLASS),
          };
          const content = (
            <>
              <span className="relative flex items-center">
                <Icon className="size-5" aria-hidden="true" />
                <span className="absolute left-full top-0 -translate-y-1/2">
                  <NavBadge node={node} />
                </span>
              </span>
              <span className="max-w-full truncate">{navLabel(t, node.label)}</span>
            </>
          );
          return screen === undefined ? (
            <button
              key={node.qualifiedName}
              type="button"
              onClick={() => setOpenMobile(true)}
              {...shared}
            >
              {content}
            </button>
          ) : (
            <KumikoLink
              key={node.qualifiedName}
              to={screenRoute(nav.route?.workspaceId, screen)}
              {...shared}
            >
              {content}
            </KumikoLink>
          );
        })}
        {settingsScreenId !== undefined && (
          <KumikoLink
            to={screenRoute(settingsWorkspaceId, settingsScreenId)}
            {...(onSettings && { "aria-current": "page" as const })}
            className={cn(ENTRY_CLASS, onSettings && ACTIVE_ENTRY_CLASS)}
          >
            <Settings className="size-5" aria-hidden="true" />
            <span className="max-w-full truncate">{t("kumiko.nav.settings")}</span>
          </KumikoLink>
        )}
      </nav>
    </NavBadgesContext.Provider>
  );
}
