import { type ReactNode, useState } from "react";
import { type ErrorNotice, errorNoticeOf } from "../app/error-reference.tsx";
import type { ActionMenuItemSpec, usePrimitives } from "../primitives.tsx";
import { needsActionConfirm, RenderEditActionConfirmDialog } from "./render-edit-action-button.tsx";
import type { RenderEditAction } from "./render-edit-types.ts";

// A menu item has no button of its own to carry RenderEditActionButton's busy
// and confirm state, so this hook owns both for every item it creates.
export function useActionMenuItems({
  Dialog,
  onError,
}: {
  readonly Dialog: ReturnType<typeof usePrimitives>["Dialog"];
  readonly onError: (notice: ErrorNotice | null) => void;
}): {
  readonly toMenuItem: (action: RenderEditAction) => ActionMenuItemSpec;
  readonly confirmDialog: ReactNode;
} {
  const [pendingAction, setPendingAction] = useState<RenderEditAction | null>(null);
  // Without it the menu can be reopened mid-write and fire the same writeHandler twice.
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const trigger = async (action: RenderEditAction): Promise<void> => {
    onError(null);
    setBusyActionId(action.id);
    try {
      await action.onPress();
    } catch (e) {
      onError(errorNoticeOf(e));
    } finally {
      setBusyActionId(null);
    }
  };
  const toMenuItem = (action: RenderEditAction): ActionMenuItemSpec => ({
    id: action.id,
    label: action.label,
    ...(action.icon !== undefined && { icon: action.icon }),
    variant: action.style === "danger" ? ("danger" as const) : ("default" as const),
    ...((busyActionId !== null || action.disabled === true) && { disabled: true }),
    ...(action.disabled === true &&
      action.disabledReason !== undefined && { disabledReason: action.disabledReason }),
    onSelect: () => {
      if (needsActionConfirm(action)) {
        setPendingAction(action);
      } else {
        void trigger(action);
      }
    },
  });
  const confirmDialog = pendingAction !== null && (
    <RenderEditActionConfirmDialog
      action={pendingAction}
      open={true}
      onOpenChange={(open) => {
        if (!open) setPendingAction(null);
      }}
      onConfirm={async () => {
        const action = pendingAction;
        setPendingAction(null);
        await trigger(action);
      }}
      Dialog={Dialog}
    />
  );
  return { toMenuItem, confirmDialog };
}
