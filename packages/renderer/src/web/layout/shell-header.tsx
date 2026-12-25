// ShellHeader — inset header bar for sidebar-based shells: SidebarTrigger
// (rail/mobile-sheet toggle), breadcrumb of the active screen, optional
// right-aligned headerActions. Shared by DefaultAppShell and WorkspaceShell so
// both carry the same header (h-14, also with a collapsed icon rail).
//
// The `data-kumiko-layout="shell-header"` marker drives `--shell-header-height`
// in styles.css (:has() selector) — the single source for the header height
// that Drawer's `belowHeader` prop also reads.

import { IN_APP_NOTIFICATION_FEATURE } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { type ReactNode, type Ref, useMemo } from "react";
import type { BreadcrumbCrumb } from "../../app/shell-breadcrumb.ts";
import type { AppSchema, FeatureSchema } from "../../index.ts";
import {
  type ActionMenuItemSpec,
  toAppSchema,
  usePageHeaderCompact,
  useTranslation,
} from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { SidebarTrigger, useSidebar } from "../ui/sidebar.tsx";
import { collectPinnedHeaderActions } from "./header-action-pinned.tsx";
import { HeaderScreenTypeContext } from "./header-overflow-menu.ts";
import { NotificationBell } from "./notification-bell.tsx";
import { usePageHeaderSlot } from "./page-header-slot.tsx";
import { useShellFocused } from "./shell-focus.tsx";
import { ShellBackArrow, ShellBreadcrumb, useHeaderRoute } from "./shell-header-breadcrumb.tsx";
import { foldsIntoOverflow, HeaderOverflow } from "./shell-header-overflow.tsx";
import { useShellNavStyle } from "./shell-style.tsx";
import { SHELL_HEADER_CONTROLS_CLASSES } from "./uniform-bar-controls.ts";

type ShellHeaderUser = {
  readonly id: string;
  readonly roles: readonly string[];
};

// With room for the open sidebar its button only shows on keyboard focus.
function useSidebarButtonHiddenOnWide(): boolean {
  const { state, isMobile } = useSidebar();
  return state === "expanded" && !isMobile;
}

// styles.css takes the bar away while its slots stay empty. The sidebar button counts as
// absent when it is not drawn ("always") or only shows on keyboard focus ("wide").
function quietMode(bar: {
  readonly holdsNothing: boolean;
  readonly navInBar: boolean;
  readonly focused: boolean;
  readonly plainNav: boolean;
  readonly buttonHiddenOnWide: boolean;
}): "always" | "wide" | undefined {
  if (!bar.holdsNothing) return undefined;
  if (bar.navInBar || (bar.focused && !bar.plainNav)) return "always";
  return bar.buttonHiddenOnWide ? "wide" : undefined;
}

// Schema screens carry their short id; a notification target is the qualified one.
function useAllScreenQns(features: AppSchema["features"]): ReadonlySet<string> {
  return useMemo(
    () =>
      new Set(
        features.flatMap((f) =>
          f.screens.map((s) =>
            s.id.includes(":screen:") ? s.id : `${f.featureName}:screen:${s.id}`,
          ),
        ),
      ),
    [features],
  );
}

export function ShellHeader({
  schema,
  user,
  // The app's headerActions (the assistant button) stay in focus mode: they are not navigation,
  // and a focused screen must not cut the user off from them. The notification bell is rendered
  // by this header itself, not passed in, and stays hidden; so does the sidebar trigger, except
  // with the plain nav style, whose panel symbol stays visible in focus mode.
  headerActions,
  allowedNavQns,
  notificationBellPlacement = "header",
  navInBar = false,
}: {
  readonly schema: AppSchema | FeatureSchema;
  readonly user?: ShellHeaderUser;
  readonly headerActions?: ReactNode;
  // The sidebar's nav set: when two navs point at the same screen, the title follows the one the sidebar shows.
  readonly allowedNavQns?: ReadonlySet<string>;
  readonly notificationBellPlacement?: "header" | "overflow";
  /** The navigation stands in a bar at the bottom, so there is no drawer to open. */
  readonly navInBar?: boolean;
}): ReactNode {
  const focused = useShellFocused();
  const plainNav = useShellNavStyle() === "plain";
  const appSchema = toAppSchema(schema);
  const allScreenQns = useAllScreenQns(appSchema.features);
  const hasInAppChannel = appSchema.features.some(
    (feature) => feature.featureName === IN_APP_NOTIFICATION_FEATURE,
  );
  const slot = usePageHeaderSlot();
  const compact = usePageHeaderCompact();
  const showsBell = !focused && user !== undefined && hasInAppChannel;
  const bellInOverflow = showsBell && notificationBellPlacement === "overflow";
  const { screenType, backCrumb, ...breadcrumb } = useHeaderRoute({
    appSchema,
    user,
    allowedNavQns,
    navInBar,
  });
  // Without a way back the bar holds no text above a body heading, so its rule would only box it in.
  const bodyHeadingOnly = breadcrumb.bodyTitle && !breadcrumb.crumbs?.length;
  const buttonHiddenOnWide = useSidebarButtonHiddenOnWide();
  const holdsNothing =
    bodyHeadingOnly &&
    slot?.title === undefined &&
    !showsBell &&
    (slot?.overflowItems?.length ?? 0) === 0;
  const quiet = quietMode({ holdsNothing, navInBar, focused, plainNav, buttonHiddenOnWide });

  return (
    <header
      data-kumiko-layout="shell-header"
      {...(plainNav && { "data-nav-style": "plain" })}
      {...(quiet !== undefined && { "data-quiet": quiet })}
      className={cn(
        "flex h-14 shrink-0 print:hidden items-center gap-3 border-b border-border pl-1.5 pr-3 md:pl-4 md:pr-6",
        plainNav && "h-[58px] md:gap-2.5 md:px-5",
        // No button in front of the title: it starts where the content below starts.
        buttonHiddenOnWide && "lg:pl-6",
        (compact || bellInOverflow) && "relative",
        // No button in front of the title: it lines up with the content below.
        navInBar && backCrumb === undefined && "max-md:pl-4",
        focused && "max-md:hidden",
        bodyHeadingOnly && "lg:border-transparent",
      )}
    >
      {/* A size container: what the actions leave over decides whether the parent crumb still fits. */}
      <div className="@container flex min-w-0 flex-1 items-center gap-3">
        <HeaderLead
          navInBar={navInBar}
          backCrumb={backCrumb}
          focused={focused}
          plainNav={plainNav}
        />
        {/* Compact: the status goes on its own line under the title, so the title keeps the width. */}
        <div
          className={cn("flex min-w-0", compact ? "flex-col justify-center" : "items-center gap-3")}
        >
          <ShellBreadcrumb {...breadcrumb} titleOverride={slot?.title} />
          <div
            ref={slot?.setStatusElement}
            data-kumiko-layout="page-header-status"
            className={cn(
              "flex items-center gap-2 empty:hidden",
              compact ? "min-w-0 max-w-full overflow-hidden whitespace-nowrap text-xs" : "shrink-0",
            )}
          />
        </div>
      </div>
      <HeaderScreenTypeContext.Provider value={screenType}>
        <ShellHeaderEnd
          compact={compact}
          actionsRef={slot?.setActionsElement}
          headerActions={headerActions}
          overflowItems={slot?.overflowItems ?? []}
          bellScreenQns={showsBell ? allScreenQns : undefined}
          bellInOverflow={bellInOverflow}
        />
      </HeaderScreenTypeContext.Provider>
    </header>
  );
}

function HeaderLead({
  navInBar,
  backCrumb,
  focused,
  plainNav,
}: {
  readonly navInBar: boolean;
  readonly backCrumb: BreadcrumbCrumb | undefined;
  readonly focused: boolean;
  readonly plainNav: boolean;
}): ReactNode {
  if (!navInBar) return <ShellSidebarTrigger focused={focused} plainNav={plainNav} />;
  return backCrumb === undefined ? null : <ShellBackArrow crumb={backCrumb} />;
}

// On a phone the app's headerActions fold into the menu, except the ones wrapped in HeaderActionPinned.
function VisibleHeaderActions({
  compact,
  headerActions,
}: {
  readonly compact: boolean;
  readonly headerActions: ReactNode;
}): ReactNode {
  const pinnedActions = compact ? collectPinnedHeaderActions(headerActions) : undefined;
  const shown = pinnedActions ?? headerActions;
  if (shown === undefined || pinnedActions?.length === 0) return null;
  return (
    <div
      data-kumiko-layout={compact ? "header-actions-pinned" : "header-actions"}
      className="flex items-center gap-2"
    >
      {shown}
    </div>
  );
}

function ShellHeaderEnd({
  compact,
  actionsRef,
  headerActions,
  overflowItems,
  bellScreenQns,
  bellInOverflow,
}: {
  readonly compact: boolean;
  readonly actionsRef: Ref<HTMLDivElement> | undefined;
  readonly headerActions: ReactNode;
  readonly overflowItems: readonly ActionMenuItemSpec[];
  readonly bellScreenQns: ReadonlySet<string> | undefined;
  readonly bellInOverflow: boolean;
}): ReactNode {
  const hasOverflow =
    bellInOverflow || (compact && foldsIntoOverflow(overflowItems, headerActions));
  return (
    <div
      className={cn(
        "ml-auto flex items-center gap-2",
        compact ? "min-w-0 max-w-[60%]" : "min-w-0 max-w-[50%] shrink-0 sm:max-w-none",
      )}
    >
      {/* Desktop: the app's actions (assistant) stand left of the screen's own actions and its "…" menu. */}
      {!compact && <VisibleHeaderActions compact={compact} headerActions={headerActions} />}
      <div
        ref={actionsRef}
        data-kumiko-layout="page-header-actions"
        className={cn(
          SHELL_HEADER_CONTROLS_CLASSES,
          "flex min-w-0 items-center gap-2 empty:hidden [&_*]:min-w-0 [&_*]:max-w-full [&_button]:overflow-hidden [&_button]:whitespace-nowrap",
          compact && "overflow-hidden",
        )}
      />
      {bellScreenQns !== undefined && !bellInOverflow && (
        <NotificationBell screenQns={bellScreenQns} />
      )}
      {compact && <VisibleHeaderActions compact={compact} headerActions={headerActions} />}
      {hasOverflow && (
        <HeaderOverflow
          items={compact ? overflowItems : []}
          headerActions={compact ? headerActions : undefined}
          {...(bellInOverflow && bellScreenQns !== undefined && { bellScreenQns })}
        />
      )}
    </div>
  );
}

function ShellSidebarTrigger({
  focused,
  plainNav,
}: {
  readonly focused: boolean;
  readonly plainNav: boolean;
}): ReactNode {
  const t = useTranslation();
  const hiddenOnWide = useSidebarButtonHiddenOnWide();
  if (focused && !plainNav) return null;
  return (
    <SidebarTrigger
      label={t("kumiko.sidebar.toggle")}
      // Rail and Cmd/Ctrl+B stay.
      {...(hiddenOnWide && {
        className:
          "lg:pointer-events-none lg:absolute lg:opacity-0 lg:focus-visible:pointer-events-auto lg:focus-visible:static lg:focus-visible:opacity-100",
      })}
      {...(plainNav && { icon: "panel-all-widths" as const })}
    />
  );
}
