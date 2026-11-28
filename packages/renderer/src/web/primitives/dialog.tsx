// Confirm dialog built on ModalShell. Cancel is always secondary; async
// onConfirm shows a spinner on the confirm button until the promise settles.

import { Loader2 } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { DialogProps } from "../../index.ts";
import { useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { ModalShell } from "./modal-shell.tsx";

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
  children,
  testId,
}: DialogProps): ReactNode {
  const t = useTranslation();
  const [loading, setLoading] = useState(false);
  const [typed, setTyped] = useState("");
  const confirmLocked =
    typeToConfirm !== undefined && (typeToConfirm === "" || typed !== typeToConfirm);
  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  // A danger dialog defaults to the safe choice, so a reflexive Enter cannot run a destructive action.
  const defaultFocus = variant === "danger" ? "cancel" : "confirm";
  const focusTarget =
    initialFocus ??
    (children === undefined && typeToConfirm === undefined ? defaultFocus : undefined);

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
      contentClassName={cn("grid w-full max-w-lg gap-4 border bg-card p-6 shadow-lg rounded-lg")}
      {...(focusTarget !== undefined && {
        // Radix's default initial focus lands on the first focusable in DOM
        // order, which is Cancel for a bare dialog.
        onOpenAutoFocus: (event: Event) => {
          event.preventDefault();
          (focusTarget === "cancel" ? cancelButtonRef : confirmButtonRef).current?.focus();
        },
      })}
    >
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
      {children !== undefined && <div>{children}</div>}
      {typeToConfirm !== undefined && (
        <label className="grid gap-1.5 text-sm">
          <span>{t("kumiko.dialog.typeToConfirm", { value: typeToConfirm })}</span>
          <input
            type="text"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            data-testid={testId !== undefined ? `${testId}-type-to-confirm` : undefined}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm"
          />
        </label>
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
          disabled={loading || confirmLocked}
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
