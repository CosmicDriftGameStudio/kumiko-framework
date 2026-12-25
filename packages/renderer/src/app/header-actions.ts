import { needsActionConfirm } from "../components/render-edit-action-button.tsx";
import type { RenderEditAction } from "../components/render-edit-types.ts";

// The primary header action always stays a visible text button: the screen's
// declared `primaryAction` if it is visible, else `edit`, else the first
// `style: "primary"` action, else the first action at all.
export function primaryHeaderAction(
  actions: readonly RenderEditAction[],
  preferredId?: string,
): RenderEditAction | undefined {
  const preferred =
    preferredId !== undefined ? actions.find((a) => a.id === preferredId) : undefined;
  return (
    preferred ??
    actions.find((a) => a.id === "edit") ??
    actions.find((a) => a.style === "primary") ??
    actions[0]
  );
}

// The undeclared fallback picks an action nobody chose for the header, so a
// destructive or confirm-gated one (a bare "x" reads as "close") may not stand alone.
function canStandAsIconButton(action: RenderEditAction | undefined): action is RenderEditAction {
  return action?.icon !== undefined && action.style !== "danger" && !needsActionConfirm(action);
}

export type CompactHeaderPrimary = {
  readonly action: RenderEditAction;
  readonly iconOnly: boolean;
};

// A declared, visible `primaryAction` is always the phone header's button, icon
// only when it has an icon (the author chose the icon, the label is its aria-label),
// so it matches the desktop header and `edit` moves into the menu. Without one the
// pencil-style icon action stays visible, falling back to the precedence-only primary.
export function compactHeaderPrimary(
  actions: readonly RenderEditAction[],
  preferredId?: string,
): CompactHeaderPrimary | undefined {
  const declared =
    preferredId !== undefined ? actions.find((a) => a.id === preferredId) : undefined;
  if (declared !== undefined) return { action: declared, iconOnly: declared.icon !== undefined };
  const iconAction = primaryHeaderAction(actions);
  return canStandAsIconButton(iconAction) ? { action: iconAction, iconOnly: true } : undefined;
}

export type SplitHeaderActions = {
  readonly buttons: readonly RenderEditAction[];
  readonly menu: readonly RenderEditAction[];
};

// The primary action leads the visible buttons, the declared inline actions follow it,
// everything else goes into the menu. A screen that lists the primary's id in its inline
// actions opts into the declared order instead: the primary keeps its position among them.
export function splitHeaderActions(
  actions: readonly RenderEditAction[],
  preferredId?: string,
  inlineIds?: readonly string[],
): SplitHeaderActions {
  const primary = primaryHeaderAction(actions, preferredId);
  if (primary !== undefined && inlineIds?.includes(primary.id) === true) {
    const visible = actions.filter(
      (action) => action.id === primary.id || inlineIds.includes(action.id),
    );
    return { buttons: visible, menu: actions.filter((action) => !visible.includes(action)) };
  }
  const others = actions.filter((action) => action.id !== primary?.id);
  const inline = others.filter((action) => inlineIds?.includes(action.id) === true);
  return {
    buttons: primary === undefined ? inline : [primary, ...inline],
    menu: others.filter((action) => !inline.includes(action)),
  };
}

export function orderPlainHeaderActions(
  actions: readonly RenderEditAction[],
  preferredId?: string,
): readonly RenderEditAction[] {
  const preferred =
    preferredId !== undefined ? actions.find((a) => a.id === preferredId) : undefined;
  return preferred === undefined ? actions : [preferred, ...actions.filter((a) => a !== preferred)];
}

export type HeaderButtonOptions = {
  readonly actions: readonly RenderEditAction[];
  readonly preferredPrimaryId?: string;
  readonly inlineActionIds?: readonly string[];
  readonly menuActionIds?: readonly string[];
  readonly collapseAfterPrimary?: boolean;
  readonly primaryInFooter?: true;
};

// Which actions stay buttons and which go into the overflow menu on a desktop header bar.
// `menuActionIds` and, when collapsing after the primary, non-inline danger actions are menu-only.
export function splitHeaderBarActions(options: HeaderButtonOptions): SplitHeaderActions {
  const { actions, preferredPrimaryId, inlineActionIds, menuActionIds, collapseAfterPrimary } =
    options;
  const menuOnly = actions.filter(
    (action) =>
      (collapseAfterPrimary === true &&
        action.style === "danger" &&
        inlineActionIds?.includes(action.id) !== true) ||
      menuActionIds?.includes(action.id) === true,
  );
  const candidates = actions.filter((action) => !menuOnly.includes(action));
  const maxPlainButtons = collapseAfterPrimary === true ? 1 : 2;
  const split =
    candidates.length <= maxPlainButtons
      ? { buttons: orderPlainHeaderActions(candidates, preferredPrimaryId), menu: [] }
      : splitHeaderActions(candidates, preferredPrimaryId, inlineActionIds);
  return { buttons: split.buttons, menu: [...split.menu, ...menuOnly] };
}

// The phone header's single button: a menu-only action is never it.
export function compactHeaderButton(
  options: HeaderButtonOptions,
): CompactHeaderPrimary | undefined {
  return compactHeaderPrimary(
    options.actions.filter((action) => options.menuActionIds?.includes(action.id) !== true),
    options.preferredPrimaryId,
  );
}

// The disabled reasons of the actions shown as text buttons, each distinct sentence once. An
// icon-only button (phone header) has no room for a line, its tooltip and aria text stay.
export function headerButtonReasons(
  options: HeaderButtonOptions & { readonly compact: boolean },
): readonly string[] {
  const shown = options.compact
    ? (() => {
        const primary = compactHeaderButton(options);
        // Pinned in the footer the button shows its label, so it has room for the reason.
        const iconOnly = primary?.iconOnly === true && options.primaryInFooter !== true;
        return primary === undefined || iconOnly ? [] : [primary.action];
      })()
    : splitHeaderBarActions(options).buttons;
  const reasons = shown.flatMap((action) =>
    action.disabled === true && action.disabledReason !== undefined ? [action.disabledReason] : [],
  );
  return [...new Set(reasons)];
}
