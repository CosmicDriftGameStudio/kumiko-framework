// Confirm dialog built on ModalShell. Cancel is always secondary; async
// onConfirm shows a spinner on the confirm button until the promise settles.

import { Loader2 } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { DialogProps } from "../../index.ts";
import { useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { focusContainerOnOpen, ModalShell, PHONE_SHEET_CLASS } from "./modal-shell.tsx";

function TypeToConfirmField({
  expected,
  typed,
  onTypedChange,
}: {
  readonly expected: string;
  readonly typed: string;
  readonly onTypedChange: (value: string) => void;
}): ReactNode {
  const t = useTranslation();
  return (
    <label className="grid gap-1.5 text-sm">
      <span>{t("kumiko.dialog.typeToConfirm", { value: expected })}</span>
      <input
        type="text"
        value={typed}
        onChange={(event) => onTypedChange(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm"
      />
    </label>
  );
}

// In a dialog with its own content a focused first button would read as a picked choice, so the
// dialog takes the focus itself; a text entry still gets it, to type right away.
function focusContentDialogOnOpen(event: Event): void {
  const content = event.target;
  if (!(content instanceof HTMLElement)) return;
  const textEntry = content.querySelector<HTMLElement>(
    "textarea:not(:disabled), input:not([type=checkbox], [type=radio], [type=hidden], :disabled)",
  );
  if (textEntry === null) {
    focusContainerOnOpen(event);
    return;
  }
  event.preventDefault();
  textEntry.focus();
}

// A danger dialog defaults to the safe choice, so a reflexive Enter cannot run a destructive action.
function initialFocusTarget({
  initialFocus,
  variant,
  children,
  typeToConfirm,
}: Pick<DialogProps, "initialFocus" | "variant" | "children" | "typeToConfirm">):
  | "cancel"
  | "confirm"
  | undefined {
  if (initialFocus !== undefined) return initialFocus;
  if (children !== undefined || typeToConfirm !== undefined) return undefined;
  return variant === "danger" ? "cancel" : "confirm";
}

function useTypeToConfirm(open: boolean, expected: string | undefined) {
  const [typed, setTyped] = useState("");
  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);
  const confirmLocked = expected !== undefined && (expected === "" || typed !== expected);
  return { typed, setTyped, confirmLocked };
}

function DialogHeading({
  title,
  description,
}: {
  readonly title: string;
  readonly description: string | undefined;
}): ReactNode {
  return (
    <div className="flex flex-col gap-1.5">
      <DialogPrimitive.Title className="text-lg font-semibold tracking-tight">
        {title}
      </DialogPrimitive.Title>
      {description !== undefined && (
        <DialogPrimitive.Description className="text-sm text-muted-foreground">
          {description}
        </DialogPrimitive.Description>
      )}
    </div>
  );
}

export function DefaultDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  hideCancel = false,
  variant = "default",
  initialFocus,
  onConfirm,
  typeToConfirm,
  confirmDisabled = false,
  children,
  testId,
}: DialogProps): ReactNode {
  const t = useTranslation();
  const [loading, setLoading] = useState(false);
  const { typed, setTyped, confirmLocked } = useTypeToConfirm(open, typeToConfirm);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  // A danger dialog defaults to the safe choice, so a reflexive Enter cannot run a destructive action.
  const focusTarget = initialFocusTarget({ initialFocus, variant, children, typeToConfirm });

  const effectiveConfirmLabel = confirmLabel ?? t("kumiko.dialog.confirm");
  const effectiveCancelLabel = cancelLabel ?? t("kumiko.dialog.cancel");

  async function handleConfirm(): Promise<void> {
    setLoading(true);
    try {
      await onConfirm();
    } finally {
      setLoading(false);
      onOpenChange(false);
    }
  }

  const isDanger = variant === "danger";
  const confirmClass = isDanger
    ? "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90"
    : "bg-primary text-primary-foreground shadow hover:bg-primary/90";

  return (
    <ModalShell
      open={open}
      onOpenChange={onOpenChange}
      testId={testId}
      closeLabel={t("kumiko.dialog.close")}
      noAriaDescription={description === undefined}
      contentClassName={cn(
        "grid w-full max-w-lg has-[table]:max-w-4xl max-h-[90dvh] overflow-y-auto gap-4 border bg-card p-6 shadow-lg rounded-lg focus:outline-hidden",
        PHONE_SHEET_CLASS,
      )}
      // Radix's default initial focus lands on the first focusable in DOM order, which is Cancel
      // for a bare dialog.
      onOpenAutoFocus={(event: Event) => {
        if (focusTarget === undefined) return focusContentDialogOnOpen(event);
        event.preventDefault();
        (focusTarget === "cancel" ? cancelButtonRef : confirmButtonRef).current?.focus();
      }}
    >
      <DialogHeading title={title} description={description} />
      {children !== undefined && <div>{children}</div>}
      {typeToConfirm !== undefined && (
        <TypeToConfirmField expected={typeToConfirm} typed={typed} onTypedChange={setTyped} />
      )}
      <div className="flex items-center justify-end gap-2">
        {!hideCancel && (
          <DialogPrimitive.Close asChild>
            <button
              ref={cancelButtonRef}
              type="button"
              disabled={loading}
              data-testid={testId !== undefined ? `${testId}-cancel` : undefined}
              className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium shadow-sm hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50"
            >
              {effectiveCancelLabel}
            </button>
          </DialogPrimitive.Close>
        )}
        <button
          ref={confirmButtonRef}
          type="button"
          onClick={() => void handleConfirm()}
          disabled={loading || confirmLocked || confirmDisabled}
          data-testid={testId !== undefined ? `${testId}-confirm` : undefined}
          className={cn(
            "inline-flex h-9 items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium",
            "disabled:pointer-events-none disabled:opacity-50",
            confirmClass,
          )}
        >
          {loading && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {effectiveConfirmLabel}
        </button>
      </div>
    </ModalShell>
  );
}
