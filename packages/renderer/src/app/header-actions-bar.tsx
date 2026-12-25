import type { ReactNode } from "react";
import { RenderEditActionButton } from "../components/render-edit-action-button.tsx";
import type { RenderEditAction } from "../components/render-edit-types.ts";
import { useActionMenuItems } from "../components/use-action-menu-items.tsx";
import { useTranslation } from "../i18n.tsx";
import type { usePrimitives } from "../primitives.tsx";
import type { ErrorNotice } from "./error-reference.tsx";
import { compactHeaderButton, splitHeaderBarActions } from "./header-actions.ts";

// Header actions bar: <=2 actions render as plain buttons; >2 with an
// `ActionOverflowMenu` primitive collapse to the primary button plus a menu
// for the rest — same rule as RowActionsCell for table rows. Owns confirm
// state for menu items: RenderEditActionButton already owns a per-button
// confirm dialog for the always-visible primary action, but a menu item has
// no button of its own to carry one.
export function HeaderActionsBar({
  actions,
  Button,
  Dialog,
  ActionOverflowMenu,
  onError,
  collapseAfterPrimary = false,
  compact = false,
  primaryInFooter = false,
  preferredPrimaryId,
  inlineActionIds,
  menuActionIds,
  PageHeader,
  reasonBelow = false,
  hideIcon = true,
  overflowTestId = "kumiko-screen-projection-detail-actions-overflow",
}: {
  /** A locked button stacks its reason under itself. Off in the shell header, where the caller shows the reasons once under the header. */
  readonly reasonBelow?: boolean;
  /** Text buttons drop their icon by default (record headers); a screen header with room keeps it. */
  readonly hideIcon?: boolean;
  /** `primaryAction` of the screen: wins over the edit/primary-style precedence. */
  readonly preferredPrimaryId?: string;
  /** `inlineActions` of the screen: stay buttons next to the primary instead of the menu. */
  readonly inlineActionIds?: readonly string[];
  /** `placement: "menu"` actions of the screen: always in the menu, never a button. */
  readonly menuActionIds?: readonly string[];
  /** Header slot layout: only the primary action stays a button, the rest goes into the menu. */
  readonly collapseAfterPrimary?: boolean;
  /** Phone-width shell header: an icon-only primary button, the rest in the shell's overflow menu. */
  readonly compact?: boolean;
  /** With `compact`: the caller draws the primary button itself, at the bottom edge. */
  readonly primaryInFooter?: boolean;
  readonly PageHeader?: ReturnType<typeof usePrimitives>["PageHeader"];
  readonly actions: readonly RenderEditAction[];
  readonly Button: ReturnType<typeof usePrimitives>["Button"];
  readonly Dialog: ReturnType<typeof usePrimitives>["Dialog"];
  readonly ActionOverflowMenu: ReturnType<typeof usePrimitives>["ActionOverflowMenu"];
  readonly onError: (notice: ErrorNotice | null) => void;
  /** Test id of the overflow menu; projectionDetail's by default. */
  readonly overflowTestId?: string;
}): ReactNode {
  const t = useTranslation();
  const { toMenuItem, confirmDialog: pendingActionDialog } = useActionMenuItems({
    Dialog,
    onError,
  });
  if (compact && PageHeader !== undefined) {
    const compactPrimary = compactHeaderButton({
      actions,
      ...(preferredPrimaryId !== undefined && { preferredPrimaryId }),
      ...(menuActionIds !== undefined && { menuActionIds }),
    });
    const overflowActions = actions.filter((a) => a !== compactPrimary?.action);
    return (
      <>
        {compactPrimary !== undefined && !primaryInFooter && (
          <RenderEditActionButton
            key={compactPrimary.action.id}
            action={compactPrimary.action}
            Button={Button}
            Dialog={Dialog}
            iconOnly={compactPrimary.iconOnly}
            onError={onError}
          />
        )}
        {overflowActions.length > 0 && (
          <PageHeader overflowItems={overflowActions.map(toMenuItem)} />
        )}
        {pendingActionDialog}
      </>
    );
  }
  const { buttons, menu } = splitHeaderBarActions({
    actions,
    collapseAfterPrimary,
    ...(preferredPrimaryId !== undefined && { preferredPrimaryId }),
    ...(inlineActionIds !== undefined && { inlineActionIds }),
    ...(menuActionIds !== undefined && { menuActionIds }),
  });
  return (
    <>
      {buttons.map((action) => (
        <RenderEditActionButton
          key={action.id}
          action={action}
          Button={Button}
          Dialog={Dialog}
          hideIcon={hideIcon}
          reasonBelow={reasonBelow}
          onError={onError}
        />
      ))}
      {menu.length > 0 && (
        <ActionOverflowMenu
          label={t("kumiko.list.row-actions.more")}
          testId={overflowTestId}
          items={menu.map(toMenuItem)}
        />
      )}
      {pendingActionDialog}
    </>
  );
}
