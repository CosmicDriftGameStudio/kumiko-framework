import type { NavIconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Ref } from "react";
import type { DataAttributes } from "./primitives.tsx";

export type ButtonBaseProps = {
  readonly type?: "button" | "submit";
  readonly onClick?: () => void | Promise<void>;
  readonly disabled?: boolean;
  /** Render a spinner instead of the children. Callers should also set
   *  `disabled` when the action is blocked until loading completes, preventing
   *  double submission. */
  readonly loading?: boolean;
  /** Semantic class — default="primary". Custom impls decide what this
   *  becomes visually; the renderers use "primary" for Save, "danger" for
   *  Delete, "secondary" for a Confirm state, "link" for inline actions in
   *  running text (no background, underline), "danger-ghost" for a
   *  destructive action as red text instead of a red fill, "ghost" for a
   *  low-emphasis primary-colored text action beside a filled primary.
   *  "plain" is a click target without fixed height, padding, centring and
   *  background, for multi-line rows and image tiles; layout via className,
   *  focus ring and disabled stay. */
  readonly variant?:
    | "primary"
    | "secondary"
    | "danger"
    | "link"
    | "danger-ghost"
    | "ghost"
    | "plain";
  /** Size—default="md". "sm" is for compact inline actions, "icon" for square icon-only buttons. */
  readonly size?: "sm" | "md" | "icon";
  /** Accessible label—required for icon-only buttons (children are only an icon or character). */
  readonly ariaLabel?: string;
  /** Tooltip — rendered as the `title` attribute. */
  readonly title?: string;
  /** Why a disabled button is disabled; shown as a tooltip on a wrapper because a disabled button takes no pointer events. */
  readonly disabledReason?: string;
  /** Below the `sm` breakpoint only the icon shows (in a square), the label stays the accessible name. */
  readonly collapseLabel?: boolean;
  /** With `collapseLabel`: a short text that stays beside the icon below `sm` (and alone below 400px; aria-hidden, the full label remains the accessible name). Web only; native shows the full label. */
  readonly collapsedLabel?: string;
  /** Toggle state for toggle buttons — web sets `aria-pressed`; leave unset for plain buttons. */
  readonly pressed?: boolean;
  /** Disclosure state for buttons that open a menu or panel — web sets `aria-expanded`. */
  readonly expanded?: boolean;
  /** Width—default="auto" (content width). "full" stretches CTA buttons to
   *  the container width (cards/panels). Other widths belong to the container's
   *  layout, not to a button prop; the kit excludes arbitrary sizing here. */
  readonly width?: "full" | "auto";
  readonly testId?: string;
  /** Layout extras, merged via cn(). */
  readonly className?: string;
  /** DOM ref on the button — escape hatch for cases that need more than
   *  a click (e.g. binding a drop-target handler). Forwarded to the element. */
  readonly ref?: Ref<HTMLButtonElement>;
  /** Icon before the label. */
  readonly icon?: NavIconKey;
  /** Icon after the label (e.g. "Continue →"). */
  readonly iconEnd?: NavIconKey;
  readonly dataAttributes?: DataAttributes;
};
