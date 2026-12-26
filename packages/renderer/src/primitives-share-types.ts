import type { ReactNode } from "react";

/** One revealed value on a `secretMint` screen's confirm phase. */
export type SecretRevealValue = {
  readonly label: string;
  /** Help text below the value, like a form field's description. */
  readonly description?: string;
  readonly value: string;
  readonly copyable: boolean;
  readonly multiline: boolean;
  /** Render `value` as a scannable QR code instead of monospaced text — for
   *  an otpauth://-style enrollment URI. Platforms without a QR-capable
   *  SecretReveal primitive fall back to the monospaced display. */
  readonly qr?: boolean;
  /** Not secret: "appUrl" holds a path of this app that the platform shows as a
   *  full address, "text" is shown as it is. Absent means a secret. */
  readonly open?: "appUrl" | "text";
};

/** One-time secret reveal — mint-form confirm phase. Renders each value
 *  monospaced (multiline splits it one line per entry, for recovery codes),
 *  with a per-value copy control when `copyable`. */
export type SecretRevealProps = {
  readonly values: readonly SecretRevealValue[];
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly testId?: string;
  /** Fires with the text that reached the clipboard: by a value's copy control, or (web) selected and
   *  copied by hand. */
  readonly onCopied?: (value: string) => void;
};

/** Thumb-reach action row for custom screens: pinned to the bottom edge on
 *  narrow viewports (above the device's safe-area inset), inline otherwise.
 *  `children` are the forward actions and share the remaining width; `back`
 *  renders an icon-only back control in front of them. */
export type StickyActionBarProps = {
  readonly children: ReactNode;
  readonly back?: { readonly onBack: () => void; readonly label: string };
  readonly testId?: string;
};

/** Copies `text` to the clipboard; the label flips to `copiedLabel` once
 *  the platform confirmed the write. */
export type CopyButtonProps = {
  readonly text: string;
  readonly label: string;
  readonly copiedLabel: string;
  /** "ghost" is the frameless button beside a main action. */
  readonly variant?: "primary" | "secondary" | "ghost";
  /** Layout extras, merged via cn(). */
  readonly className?: string;
  readonly testId?: string;
  /** Fires once the clipboard holds `text`, never after a refused write. */
  readonly onCopied?: () => void;
};

/** Hands `text` to another app. "whatsapp" opens a WhatsApp chat prefilled
 *  with the text (to `phone` when given, otherwise the contact picker);
 *  "system" opens the platform share sheet and renders nothing where the
 *  platform has none. */
export type ShareButtonProps = {
  readonly text: string;
  readonly label: string;
  readonly variant?: "primary" | "secondary";
  /** Layout extras, merged via cn(). */
  readonly className?: string;
  readonly testId?: string;
} & (
  | { readonly target: "whatsapp"; readonly phone?: string }
  | { readonly target: "system"; readonly title?: string; readonly url?: string }
);

export type PromoPanelAction =
  | { readonly label: string; readonly href: string; readonly testId?: string }
  | { readonly label: string; readonly onClick: () => void; readonly testId?: string };

/** Offer surface for upsells (e.g. "create an account"): its own tinted
 *  panel with eyebrow, headline, benefit content and one call to action, so
 *  an offer never reads like an info or error banner. */
export type PromoPanelProps = {
  readonly title: string;
  readonly eyebrow?: string;
  readonly children?: ReactNode;
  readonly action?: PromoPanelAction;
  readonly testId?: string;
};

/** Semantic picture of an `EmptyState`; each platform maps it to its own icon, so
 *  platform-neutral code never imports an icon library. */
export type EmptyStateIcon = "unavailable" | "not-found";

/** Calm centered "nothing here" page: icon in a soft circle, title, one explanation and
 *  the way out as `actions`. */
export type EmptyStateProps = {
  readonly icon: EmptyStateIcon;
  readonly title: string;
  readonly description?: ReactNode;
  readonly actions?: ReactNode;
  readonly testId?: string;
};

/** Width class of a field cell inside a `flow` grid: sized by what the field holds. */
export type FieldCellWidth =
  "text" | "number" | "money" | "date" | "timestamp" | "select" | "full" | "toggle";

/** Span wrapper for a child within a grid. Web: `style={{gridColumn: span N}}`;
 *  native implementations calculate the width themselves. */
export type GridCellProps = {
  readonly span?: number;
  /** Only read inside a `flow` grid. */
  readonly width?: FieldCellWidth;
  /** Hidden below the `sm` breakpoint. */
  readonly hideOnNarrow?: boolean;
  /** Fires when an input, textarea or select inside the cell loses focus, also to another control of the same cell. */
  readonly onFieldBlur?: () => void;
  readonly children: ReactNode;
};
