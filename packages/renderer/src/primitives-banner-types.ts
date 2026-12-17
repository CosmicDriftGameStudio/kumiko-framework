import type { NavIconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";

/** Banner for an inline message or page state (for example, "Loading…" or
 *  "Screen not found"). `padded` adds outer spacing so the banner does not
 *  touch the main border edge to edge, which matters because `<main>` no
 *  longer provides its own padding. */
export type BannerProps = {
  /** "error" for alerts (conflict, network error), "info" for neutral placeholders (not-found,
   *  loading), "loading" for load states, "warning" for a non-blocking but attention-grabbing
   *  notice (e.g. secretMint's "this is shown only once"), "primary" for a call-to-action
   *  notice (neutral background, accent in the primary color; pair it with `title` and
   *  `actions`), "hint" for a quiet aside on a muted background (e.g. per-entry results of a
   *  submit, with an "Open" link in `actions`), "ok" for a completed state (e.g. "Done"),
   *  "assist" for an AI hint: soft primary surface, primary text, no border. */
  readonly variant?:
    | "error"
    | "info"
    | "loading"
    | "warning"
    | "primary"
    | "hint"
    | "ok"
    | "assist";
  /** Title and text run on one line (text right behind the bold title); the text is dropped below sm, so a phone shows title and actions only. */
  readonly inline?: boolean;
  /** Spins the icon to show a running process; the spin stops under `prefers-reduced-motion`. */
  readonly busy?: boolean;
  /** "compact" is one line: the title reads inline before the text. */
  readonly density?: "default" | "compact";
  /** Icon left of the text. */
  readonly icon?: NavIconKey;
  /** Bold heading above `children`, inside the text column. */
  readonly title?: ReactNode;
  /** Replaces `title` below sm. */
  readonly narrowTitle?: ReactNode;
  /** Replaces `children` below sm and stays visible there even when `inline` drops the text. */
  readonly narrowText?: ReactNode;
  readonly titleTestId?: string;
  readonly children?: ReactNode;
  /** Structured text after `children`; `strong` parts render emphasized.
   *  Use instead of markup in strings. */
  readonly parts?: readonly { readonly text: string; readonly strong?: boolean }[];
  /** Optional—additional buttons or elements to the right of the text (for
   *  example, "Neu laden"). Inline, not a separate block. */
  readonly actions?: ReactNode;
  /** Where `actions` sit: `end` (default) right of the text, `below` under it. */
  readonly actionsPlacement?: "end" | "below";
  /** Adds outer spacing around the banner for page states where it renders
   *  alone in the main area (KumikoScreen "not-found", "loading", etc.). The
   *  web implementation adds p-6 as margin around the banner. */
  readonly padded?: boolean;
  readonly testId?: string;
  /** Announces the banner to screen readers without interrupting them (a status, not an alert). */
  readonly live?: "polite";
  /** Set when a `<Field>` wraps this Banner as its control (no actual
   *  input exists for the label to target — see render-field.tsx's
   *  unsupported-field-type fallback). The web implementation uses
   *  it to derive `role="group"` + `aria-labelledby`, not `htmlFor`: a
   *  `<label for>` on a non-labelable element like a `<div>` is inert for
   *  screen readers. */
  readonly id?: string;
};
