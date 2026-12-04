import { isUiAccessGranted } from "@cosmicdrift/kumiko-framework/ui-types";
import type { WorkspaceDefinition } from "@cosmicdrift/kumiko-types/workspace";
import type { ReactNode } from "react";
import { useTranslation } from "../../i18n.tsx";

export function WorkspaceNote({
  note,
  userRoles,
}: {
  readonly note: WorkspaceDefinition["note"];
  readonly userRoles: readonly string[] | undefined;
}): ReactNode {
  const t = useTranslation();
  if (note === undefined || !isUiAccessGranted({ roles: note.roles }, userRoles)) return null;
  const hiddenForRoles = note.hiddenForRoles ?? [];
  if (userRoles?.some((role) => hiddenForRoles.includes(role)) === true) return null;
  return (
    <p className="px-3 py-2 text-xs text-sidebar-foreground/60 group-data-[collapsible=icon]:hidden">
      {t(note.label)}
    </p>
  );
}
