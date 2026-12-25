// Shared Radix dialog chrome for confirm Dialog + image Lightbox.
// Not exported from the package — only an internal building block.

import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "../lib/cn.ts";

/** One veil for dialogs and drawers: dark, not blurred. */
export const OVERLAY_DIM_PERCENT = 32;

/** Anchors a dialog to the bottom edge below `sm`, within thumb reach. */
export const PHONE_SHEET_CLASS =
  "max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:max-w-none";

export type ModalShellProps = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
  readonly testId?: string;
  readonly contentClassName?: string;
  /** Radix wants aria-describedby={undefined} when there is no Description. */
  readonly noAriaDescription?: boolean;
  readonly closeLabel?: string;
  readonly showCloseButton?: boolean;
  readonly closeButtonClassName?: string;
  /** Lets the caller take over Radix's initial-focus target — call
   *  `event.preventDefault()` and focus the desired element yourself. */
  readonly onOpenAutoFocus?: (event: Event) => void;
  readonly onContentKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  readonly onEscapeKeyDown?: (event: globalThis.KeyboardEvent) => void;
};

export function focusContainerOnOpen(event: Event): void {
  event.preventDefault();
  if (event.target instanceof HTMLElement) event.target.focus();
}

export function ModalShell({
  open,
  onOpenChange,
  children,
  testId,
  contentClassName,
  noAriaDescription,
  closeLabel,
  showCloseButton = true,
  closeButtonClassName,
  onOpenAutoFocus,
  onContentKeyDown,
  onEscapeKeyDown,
}: ModalShellProps): ReactNode {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          style={{ backgroundColor: `rgb(0 0 0 / ${OVERLAY_DIM_PERCENT}%)` }}
          className="fixed inset-0 z-50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
        />
        <DialogPrimitive.Content
          data-testid={testId}
          {...(noAriaDescription && { "aria-describedby": undefined })}
          {...(onOpenAutoFocus !== undefined && { onOpenAutoFocus })}
          {...(onContentKeyDown !== undefined && { onKeyDown: onContentKeyDown })}
          {...(onEscapeKeyDown !== undefined && { onEscapeKeyDown })}
          className={cn(
            "fixed left-[50%] top-[50%] z-50 translate-x-[-50%] translate-y-[-50%]",
            "data-[state=open]:animate-in data-[state=closed]:animate-out",
            "data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
            "data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
            contentClassName,
          )}
        >
          {children}
          {showCloseButton && closeLabel !== undefined && (
            <DialogPrimitive.Close asChild>
              <button
                type="button"
                aria-label={closeLabel}
                className={cn(
                  "absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none",
                  closeButtonClassName,
                )}
              >
                <X className="size-4" />
              </button>
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
