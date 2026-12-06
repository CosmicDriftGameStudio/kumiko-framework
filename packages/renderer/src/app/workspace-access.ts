import { isUiAccessGranted } from "@cosmicdrift/kumiko-framework/ui-types";
import type { AppSchema, WorkspaceSchema } from "./feature-schema.ts";

export function workspaceLabel(t: (key: string) => string, workspace: WorkspaceSchema): string {
  const { label } = workspace.definition;
  return label.includes(".") ? t(label) : label;
}

export function isFooterWorkspace(workspace: WorkspaceSchema): boolean {
  return workspace.definition.placement === "sidebar-footer";
}

function byOrderThenInsertion(a: WorkspaceSchema, b: WorkspaceSchema): number {
  // Missing `order` sorts last; ties keep insertion order via stable sort.
  const ao = a.definition.order ?? Number.POSITIVE_INFINITY;
  const bo = b.definition.order ?? Number.POSITIVE_INFINITY;
  return ao - bo;
}

export function filterByAccess(
  workspaces: readonly WorkspaceSchema[],
  userRoles: readonly string[] | undefined,
): readonly WorkspaceSchema[] {
  return [...workspaces]
    .filter((ws) => isUiAccessGranted(ws.definition.access, userRoles))
    .sort(byOrderThenInsertion);
}

export function resolveDefaultId(
  visible: readonly WorkspaceSchema[],
  preferredShortId: string | undefined,
): string | undefined {
  // 1. Caller-pinned preference (URL or test prop) wins if it's accessible.
  if (preferredShortId !== undefined) {
    const match = visible.find((ws) => ws.definition.id === preferredShortId);
    if (match !== undefined) return match.definition.id;
  }
  // 2. Engine-declared default if accessible.
  const defaulted = visible.find((ws) => ws.definition.default === true);
  if (defaulted !== undefined) return defaulted.definition.id;
  // 3. First workspace the user can see; footer workspaces are only entered on purpose.
  return (visible.find((ws) => !isFooterWorkspace(ws)) ?? visible[0])?.definition.id;
}

/** The chosen workspace while the user can still see it, otherwise the default chain. */
export function resolveActiveWorkspaceId(
  visible: readonly WorkspaceSchema[],
  chosenId: string | undefined,
  initialId: string | undefined,
): string | undefined {
  if (chosenId !== undefined && visible.some((ws) => ws.definition.id === chosenId)) {
    return chosenId;
  }
  return resolveDefaultId(visible, initialId);
}

/** Nav entries that may show for the active workspace. `undefined` means no filter (the schema
 *  declares no workspaces); a declared workspace set without a visible active one shows nothing,
 *  so a role change cannot leak entries of a workspace the user lost. */
export function allowedNavQnsFor(
  app: AppSchema,
  activeWorkspace: WorkspaceSchema | undefined,
): ReadonlySet<string> | undefined {
  if (app.workspaces === undefined || app.workspaces.length === 0) return undefined;
  if (activeWorkspace === undefined) return new Set<string>();
  return new Set(activeWorkspace.navMembers);
}
