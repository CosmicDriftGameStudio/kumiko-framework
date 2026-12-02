import type { ReactNode } from "react";
import { useState } from "react";
import { type ErrorNotice, errorNoticeOf } from "../app/error-reference.tsx";
import { COMPACT_TAP_CLASSES } from "../compact-tap-classes.ts";
import { type FooterActionMarker, usePrimitives } from "../primitives.tsx";
import type { RenderEditAction } from "./render-edit-types.ts";

// Same rule as RowActionWriteHandler: "danger" forces a confirm even
// without an explicit confirm key — unless `confirmRequired` overrides it
// (schema-driven navigate/drawer actions, where the target form is itself
// the confirmation).
export function needsActionConfirm(
  action: Pick<RenderEditAction, "confirmRequired" | "style"> & { readonly confirm?: unknown },
): boolean {
  return action.confirm !== undefined || (action.confirmRequired ?? action.style === "danger");
}

export function RenderEditActionConfirmDialog({
  action,
  open,
  onOpenChange,
  onConfirm,
  Dialog,
}: {
  readonly action: RenderEditAction;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void | Promise<void>;
  readonly Dialog: ReturnType<typeof usePrimitives>["Dialog"];
}): ReactNode {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={action.confirmTitle ?? action.label}
      {...(action.confirm !== undefined && { description: action.confirm })}
      confirmLabel={action.confirmLabel ?? action.label}
      {...(action.style === "danger" && { variant: "danger" as const })}
      onConfirm={onConfirm}
      {...(action.typeToConfirm !== undefined && { typeToConfirm: action.typeToConfirm })}
      testId={`render-edit-action-${action.id}-dialog`}
    />
  );
}

const OUTLINED_DANGER_CLASSES = "text-destructive hover:text-destructive";

// `display: "link"` wins over a plain style; only a danger style keeps its look.
function actionButtonVariant(action: RenderEditAction, outlinedDanger: boolean) {
  if (outlinedDanger && action.style === "danger") return "secondary" as const;
  return action.display === "link" && action.style !== "danger"
    ? ("link" as const)
    : (action.style ?? "secondary");
}

function actionButtonLookProps(
  action: RenderEditAction,
  look: {
    readonly showIconOnly: boolean;
    readonly hideIcon: boolean;
    readonly outlinedDanger: boolean;
    readonly size: "sm" | undefined;
    readonly className: string | undefined;
  },
) {
  const { showIconOnly, hideIcon, outlinedDanger, size, className } = look;
  const buttonClassName = [
    !showIconOnly && size !== undefined ? COMPACT_TAP_CLASSES : undefined,
    outlinedDanger && action.style === "danger" ? OUTLINED_DANGER_CLASSES : undefined,
    className,
  ]
    .filter((name) => name !== undefined)
    .join(" ");
  const showIcon = action.icon !== undefined && (!hideIcon || showIconOnly);
  return {
    variant: actionButtonVariant(action, outlinedDanger),
    ...actionButtonDisabledProps(action),
    ...(showIcon && { icon: action.icon }),
    ...(!showIconOnly && size !== undefined && { size }),
    ...(buttonClassName !== "" && { className: buttonClassName }),
    ...(showIconOnly && {
      size: "icon" as const,
      ariaLabel: action.label,
      title: iconOnlyTitle(action),
    }),
  };
}

function actionButtonDisabledProps(action: RenderEditAction) {
  if (action.disabled !== true) return {};
  return {
    disabled: true,
    ...(action.disabledReason !== undefined && { disabledReason: action.disabledReason }),
  };
}

function iconOnlyTitle(action: RenderEditAction): string {
  return action.disabled === true && action.disabledReason !== undefined
    ? `${action.label}: ${action.disabledReason}`
    : action.label;
}

// One header action + its own busy/confirm state — same pattern as
// render-list.tsx's ToolbarActionView (each RenderEditAction is
// independently bound by the caller, there is no shared trigger pipeline
// to hook into like the built-in onDelete/onSubmit paths have).
export function RenderEditActionButton({
  action,
  iconOnly = false,
  hideIcon = false,
  outlinedDanger = false,
  size,
  className,
  reasonBelow = false,
  Button,
  Dialog,
  onError,
}: {
  readonly action: RenderEditAction;
  /** A disabled action with a `disabledReason` shows the reason as a muted line under the button, so it reads without hover (touch has none). Not for icon-only buttons. */
  readonly reasonBelow?: boolean;
  /** Group-level collapse (see `shouldRenderActionsIconOnly`) — only takes
   *  effect when this action actually resolved an icon. */
  readonly iconOnly?: boolean;
  /** Record-header actions are text-only; the icon still shows when collapsed to icon-only. */
  readonly hideIcon?: boolean;
  /** A danger action renders as an outlined button with destructive text instead of a filled red one; its confirm rule is unchanged. */
  readonly outlinedDanger?: boolean;
  /** Compact buttons for dense rows; an icon-only collapse keeps its own size. */
  readonly size?: "sm";
  /** Layout extras on the button, merged with the compact-tap classes. */
  readonly className?: string;
  readonly Button: ReturnType<typeof usePrimitives>["Button"];
  readonly Dialog: ReturnType<typeof usePrimitives>["Dialog"];
  readonly onError: (notice: ErrorNotice | null) => void;
} & FooterActionMarker): ReactNode {
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const trigger = async (): Promise<void> => {
    setBusy(true);
    onError(null);
    try {
      await action.onPress();
    } catch (e) {
      onError(errorNoticeOf(e));
    } finally {
      setBusy(false);
    }
  };

  const { FillContainer, Text } = usePrimitives();
  const showIconOnly = iconOnly && action.icon !== undefined;
  const visibleReason =
    reasonBelow && !showIconOnly && action.disabled === true ? action.disabledReason : undefined;
  const stackWithReason = (button: ReactNode): ReactNode =>
    visibleReason === undefined ? (
      button
    ) : (
      <FillContainer className="items-start gap-1">
        {button}
        <Text variant="muted" testId={`render-edit-action-${action.id}-disabled-reason`}>
          {visibleReason}
        </Text>
      </FillContainer>
    );

  return (
    <>
      {stackWithReason(
        <Button
          type="button"
          loading={busy}
          {...actionButtonLookProps(action, {
            showIconOnly,
            hideIcon,
            outlinedDanger,
            size,
            className,
          })}
          onClick={() => {
            if (needsActionConfirm(action)) {
              setConfirmOpen(true);
            } else {
              void trigger();
            }
          }}
          testId={`render-edit-action-${action.id}`}
        >
          {showIconOnly ? null : action.label}
        </Button>,
      )}
      <RenderEditActionConfirmDialog
        action={action}
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={trigger}
        Dialog={Dialog}
      />
    </>
  );
}
