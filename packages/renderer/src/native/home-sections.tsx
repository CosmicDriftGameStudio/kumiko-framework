import type { ReactNode } from "react";
import { useNav } from "../app/nav.tsx";
import { lastSegment, useTranslation } from "../index.ts";
import { NativeDashboardBody } from "./dashboard-body.tsx";
import type { HomeDashboard, homeGroupsOf } from "./home-groups.ts";
import type { HomeListTarget } from "./home-lists.ts";
import { EntryGroup } from "./home-parts.tsx";
import type { SidebarSelection } from "./native-home.tsx";

/** The home dashboard card (when shown) above the menu groups. */
export function HomeSections({
  dashboard,
  groups,
  targets,
  sidebar,
  onNavigate,
}: {
  readonly dashboard: HomeDashboard | undefined;
  readonly groups: ReturnType<typeof homeGroupsOf>;
  readonly targets: ReadonlyMap<string, HomeListTarget>;
  readonly sidebar: SidebarSelection | undefined;
  /** Called just before an entry opens, e.g. to close the page it was picked on. */
  readonly onNavigate?: () => void;
}): ReactNode {
  const nav = useNav();
  const t = useTranslation();
  return (
    <>
      {dashboard === undefined ? null : (
        <NativeDashboardBody
          embedded
          asHome
          featureName={dashboard.featureName}
          screen={dashboard.screen}
          translate={t}
        />
      )}
      {groups.map((group) => (
        <EntryGroup
          key={group.title ?? group.entries[0]?.qualifiedName}
          group={group}
          targets={targets}
          selectedScreenId={sidebar?.selectedScreenId}
          onOpen={(screenQn) => {
            onNavigate?.();
            if (sidebar === undefined) nav.navigate({ screenId: lastSegment(screenQn) });
            else sidebar.onSelect({ screenId: lastSegment(screenQn) });
          }}
        />
      ))}
    </>
  );
}
