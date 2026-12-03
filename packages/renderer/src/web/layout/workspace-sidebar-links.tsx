// Sidebar entries of a workspace with placement "sidebar-footer": a footer link into it from the
// other workspaces, and while it is active a heading plus a back link to the working workspace.

import { ArrowLeft, type Folder } from "lucide-react";
import type { ReactNode } from "react";
import type { WorkspaceSchema } from "../../index.ts";
import { useTranslation } from "../../index.ts";
import { NAV_ICONS } from "../icons.tsx";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar.tsx";
import { workspaceLabel } from "./workspace-switcher.tsx";

const ICON_LOOKUP: Readonly<Record<string, typeof Folder | undefined>> = NAV_ICONS;

export function isFooterWorkspace(workspace: WorkspaceSchema): boolean {
  return workspace.definition.placement === "sidebar-footer";
}

export function WorkspaceFooterLinks({
  workspaces,
  onSelect,
}: {
  readonly workspaces: readonly WorkspaceSchema[];
  readonly onSelect: (workspaceId: string) => void;
}): ReactNode {
  const t = useTranslation();
  if (workspaces.length === 0) return null;
  return (
    <SidebarMenu data-kumiko-layout="workspace-footer-links">
      {workspaces.map((workspace) => {
        const { id, icon } = workspace.definition;
        const label = workspaceLabel(t, workspace);
        const FooterIcon =
          icon !== undefined && Object.hasOwn(NAV_ICONS, icon) ? ICON_LOOKUP[icon] : undefined;
        return (
          <SidebarMenuItem key={id}>
            <SidebarMenuButton tooltip={label} onClick={() => onSelect(id)}>
              {FooterIcon !== undefined && <FooterIcon aria-hidden="true" />}
              <span className="truncate">{label}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

export function WorkspaceBackHeader({
  workspace,
  onBack,
}: {
  readonly workspace: WorkspaceSchema;
  readonly onBack: (() => void) | undefined;
}): ReactNode {
  const t = useTranslation();
  return (
    <SidebarMenu data-kumiko-layout="workspace-back-header">
      {onBack !== undefined && (
        <SidebarMenuItem>
          <SidebarMenuButton tooltip={t("kumiko.workspace.backToWork")} onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            <span className="truncate">{t("kumiko.workspace.backToWork")}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      )}
      <SidebarMenuItem>
        <h2 className="truncate px-2 py-1 font-semibold text-sm group-data-[collapsible=icon]:hidden">
          {workspaceLabel(t, workspace)}
        </h2>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
