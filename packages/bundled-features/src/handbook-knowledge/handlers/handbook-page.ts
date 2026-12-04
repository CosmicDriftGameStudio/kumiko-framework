import { hasAccess, type Registry, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";

export const HANDBOOK_PAGE_ENTITY = "handbookPage";

type StartAccessCheck = (start: string | undefined) => string | undefined;

export function startVisibleToCaller(
  user: Pick<SessionUser, "roles">,
  registry: Pick<Registry, "getWriteHandler">,
): StartAccessCheck {
  return (start) =>
    start !== undefined && hasAccess(user, registry.getWriteHandler(start)?.access)
      ? start
      : undefined;
}
