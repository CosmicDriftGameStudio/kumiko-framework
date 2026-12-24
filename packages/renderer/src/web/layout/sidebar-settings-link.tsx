import { Settings } from "lucide-react";
import type { ReactNode } from "react";
import { useNav, useTranslation } from "../../index.ts";
import { KumikoLink } from "../app/nav.tsx";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar.tsx";

export function SidebarSettingsLink({
  screenId,
  workspaceId,
}: {
  readonly screenId: string;
  readonly workspaceId?: string | undefined;
}): ReactNode {
  const nav = useNav();
  const t = useTranslation();
  const label = t("kumiko.nav.settings");
  const active = nav.route?.screenId === screenId;
  return (
    <SidebarMenu data-kumiko-layout="sidebar-settings">
      <SidebarMenuItem>
        <SidebarMenuButton asChild isActive={active} tooltip={label}>
          <KumikoLink
            to={{ screenId, ...(workspaceId !== undefined && { workspaceId }) }}
            {...(active && { "aria-current": "page" as const })}
          >
            <Settings aria-hidden="true" />
            <span className="truncate">{label}</span>
          </KumikoLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
