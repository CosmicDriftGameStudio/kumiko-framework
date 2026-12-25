import type { IconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import { Loader2 } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { ButtonProps } from "../../index.ts";
import { NAV_ICONS } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { Button as UiButton } from "../ui/button.tsx";
import "../react-css-custom-properties.ts";

// ---- Button (vendored shadcn ui/button) ----

// Contract variant -> shadcn variant: secondary has always been the
// bordered bg-background look = shadcn's `outline`. primary->default,
// danger->destructive, link->link (no bg, underline on hover).
const BUTTON_VARIANT = {
  primary: "default",
  secondary: "outline",
  danger: "destructive",
  link: "link",
  "danger-ghost": "ghost",
  ghost: "ghost",
} as const;

const BUTTON_SIZE = {
  sm: "sm",
  md: "default",
  icon: "icon",
} as const;

// Closed IconKey vocabulary, checked against the shared NAV_ICONS registry
// (icons.tsx) — an unknown key (schema data isn't statically typed against
// IconKey the way this prop is) renders no icon instead of crashing, same
// fallback shape as fieldIconFor above.
export function actionIconFor(icon: IconKey | undefined): IconKey | undefined {
  return icon !== undefined && Object.hasOwn(NAV_ICONS, icon) ? icon : undefined;
}

// Shared by DefaultButton's `secondary` variant and triggers that need Radix `asChild`
// prop forwarding (which DefaultButton does not support), so both stay visually identical.
export const SECONDARY_BUTTON_EXTRA_CLASSES = "border-input hover:bg-muted";

const PLAIN_BUTTON_CLASSES =
  "min-w-0 cursor-pointer rounded-md text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";

export function DefaultButton({
  type = "button",
  onClick,
  disabled,
  loading,
  variant = "primary",
  size = "md",
  ariaLabel,
  title,
  disabledReason,
  collapseLabel,
  collapsedLabel,
  pressed,
  expanded,
  width = "auto",
  children,
  testId,
  className,
  ref,
  icon,
  iconEnd,
  dataAttributes,
}: ButtonProps): ReactNode {
  const reasonId = useId();
  const reasonShown = disabled === true && disabledReason !== undefined;
  // Bypasses UiButton: its base classes (h-9, nowrap, centred, svg size-4) would bend a row or tile.
  if (variant === "plain") {
    return (
      <button
        ref={ref}
        type={type}
        onClick={onClick}
        disabled={disabled === true || loading === true}
        {...dataAttributes}
        data-testid={testId}
        data-loading={loading === true ? "true" : undefined}
        aria-label={ariaLabel}
        aria-pressed={pressed}
        aria-expanded={expanded}
        title={title}
        className={cn(PLAIN_BUTTON_CLASSES, width === "full" ? "w-full" : "", className)}
      >
        {children}
      </button>
    );
  }
  // The link variant renders text-like (inline link in running text/banner),
  // not as a padded surface; width="full" stretches CTA buttons in cards/panels.
  const resolvedClassName = cn(
    variant === "link" ? "h-auto px-0 py-0 has-[>svg]:px-0" : "",
    variant === "danger-ghost"
      ? "text-destructive hover:text-destructive hover:bg-destructive/10"
      : "",
    variant === "ghost" ? "text-primary hover:text-primary hover:bg-primary/10" : "",
    variant === "secondary" ? SECONDARY_BUTTON_EXTRA_CLASSES : "",
    // Primary tint, not bg-accent: accent equals the secondary fill on the default theme, so a pressed button would look idle.
    pressed === true
      ? "border-primary bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary"
      : "",
    width === "full" ? "w-full" : "",
    collapseLabel === true
      ? collapsedLabel === undefined
        ? "max-sm:size-10 max-sm:px-0"
        : "max-sm:h-10 max-sm:px-3"
      : "",
    className,
  );
  const IconStart = icon !== undefined ? NAV_ICONS[icon] : undefined;
  const IconEnd = iconEnd !== undefined ? NAV_ICONS[iconEnd] : undefined;
  // Loading swaps the leading icon slot for a spinner and keeps `children` —
  // replacing the label would shift the button's width mid-submit.
  const leading =
    loading === true ? (
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
    ) : IconStart !== undefined ? (
      <IconStart
        // A collapsed label needs the room on the narrowest phones; its words say enough.
        className={cn("size-4", collapsedLabel !== undefined && "max-[399px]:hidden")}
        aria-hidden="true"
      />
    ) : null;
  const button = (
    <UiButton
      ref={ref}
      type={type}
      onClick={onClick}
      disabled={disabled === true || loading === true}
      {...dataAttributes}
      data-testid={testId}
      data-loading={loading === true ? "true" : undefined}
      variant={BUTTON_VARIANT[variant]}
      size={BUTTON_SIZE[size]}
      aria-label={ariaLabel}
      aria-describedby={reasonShown ? reasonId : undefined}
      aria-pressed={pressed}
      aria-expanded={expanded}
      title={title ?? (size === "icon" ? ariaLabel : undefined)}
      className={resolvedClassName}
    >
      {leading}
      {collapseLabel === true ? (
        <>
          <span className="max-sm:sr-only">{children}</span>
          {collapsedLabel !== undefined && (
            <span aria-hidden="true" className="sm:hidden">
              {collapsedLabel}
            </span>
          )}
        </>
      ) : (
        children
      )}
      {IconEnd !== undefined && <IconEnd className="size-4" aria-hidden="true" />}
    </UiButton>
  );
  // A disabled button takes no pointer events, so its own title never shows; the wrapper carries the disabledReason tooltip. Only that case is wrapped: the wrapper would swallow layout classes from `className`.
  return reasonShown ? (
    <span title={disabledReason} className={width === "full" ? "flex w-full" : "inline-flex"}>
      <span id={reasonId} className="sr-only">
        {disabledReason}
      </span>
      {button}
    </span>
  ) : (
    button
  );
}
