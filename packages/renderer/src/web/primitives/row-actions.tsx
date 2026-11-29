import type { RowActionDisplay } from "@cosmicdrift/kumiko-framework/ui-types";
import { ChevronDown, Loader2, MoreHorizontal, Plus } from "lucide-react";
import { type ComponentPropsWithoutRef, type ReactNode, useState } from "react";
import { COMPACT_TAP_CLASSES } from "../../compact-tap-classes.ts";
import type { ListRowViewModel } from "../../headless/index.ts";
import type { DataTableRowAction, DataTableRowActionMode } from "../../index.ts";
import {
  type ActionMenuItemSpec,
  type ActionOverflowMenuProps,
  needsActionConfirm,
  shouldRenderActionsIconOnly,
  useTranslation,
  WriteFailedError,
} from "../../index.ts";
import { Icon } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { Button as UiButton } from "../ui/button.tsx";
import { DefaultDialog } from "./dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu.tsx";
import { useToast } from "./toast.tsx";
import "../react-css-custom-properties.ts";
import { actionIconFor, SECONDARY_BUTTON_EXTRA_CLASSES } from "./button.tsx";

// RowAction carries no AI marker; the sparkles icon is the convention for an
// AI-prepared action (same as record guidance), so it selects the soft look.
function isSoftAiAction(action: { readonly style?: string }, icon: unknown): boolean {
  return action.style !== "danger" && icon === "sparkles";
}

// The primary row action always remains a visible text button: `edit` when declared,
// otherwise the first visible action ("Edit appears in every row, always, as text").
function primaryRowAction(actions: readonly DataTableRowAction[]): DataTableRowAction | undefined {
  return actions.find((a) => a.id === "edit") ?? actions[0];
}

// RowActionsCell renders the row actions depending on `mode`:
//   - "adaptive" (default): when the row itself is the link (`rowIsLink`)
//     every action sits in the kebab; otherwise the primary action (see
//     `primaryRowAction`) is a link-button and the rest goes into the kebab.
//     A single action never gets a kebab.
//   - "inline": ALWAYS inline buttons, left-aligned + full-width, even for
//     >2 (no kebab). `w-full justify-start` pins the first button to the
//     column's left edge so it sits at the same position across rows
//     (otherwise it would drift with differently-sized labels).
//   - "menu": every action in the kebab, whatever its `display`.
// The isVisible filter runs here; an action hidden for a given row never
// reaches render. If every action is hidden, the cell stays empty (no
// phantom column).
function confirmTextOf(
  confirm: NonNullable<DataTableRowAction["confirm"] | DataTableRowAction["confirmTitle"]>,
  row: ListRowViewModel,
): string {
  return typeof confirm === "function" ? confirm(row) : confirm;
}

function disabledReasonOf(action: DataTableRowAction, row: ListRowViewModel): string | undefined {
  const { disabledReason } = action;
  return typeof disabledReason === "function" ? disabledReason(row) : disabledReason;
}

function menuDisabledReason(action: DataTableRowAction, row: ListRowViewModel): string | undefined {
  return action.isDisabled?.(row) === true ? disabledReasonOf(action, row) : undefined;
}

export function RowActionsCell({
  row,
  actions,
  mode = "adaptive",
  rowIsLink = false,
  compact = false,
  small = false,
}: {
  readonly row: ListRowViewModel;
  readonly actions: readonly DataTableRowAction[];
  readonly mode?: DataTableRowActionMode;
  readonly rowIsLink?: boolean;
  readonly compact?: boolean;
  /** Small bordered buttons without the phone touch height; for buttons sitting inside a card. */
  readonly small?: boolean;
}): ReactNode {
  const visible = actions.filter((a) => a.isVisible === undefined || a.isVisible(row));
  if (visible.length === 0) return null;
  const hasExplicitDisplay = visible.some((a) => a.display !== undefined);
  if (mode === "menu") {
    return (
      <div className="inline-flex items-center justify-end">
        <RowActionsKebab row={row} actions={visible} />
      </div>
    );
  }
  if (mode === "inline") {
    // Teil C: >2 actions all carrying an icon collapse to icon-only —
    // otherwise "inline" is exactly the wall-to-wall text-button problem
    // this feature exists to fix. An author-set `display` takes that choice over.
    const iconOnly = !hasExplicitDisplay && shouldRenderActionsIconOnly(visible);
    return (
      <div className="flex w-full flex-nowrap items-center gap-1 justify-start whitespace-nowrap">
        {visible.map((a) => (
          <RowActionButton key={a.id} row={row} action={a} iconOnly={iconOnly} compact={compact} />
        ))}
      </div>
    );
  }
  if (hasExplicitDisplay) {
    const inline = visible.filter((a) => a.display !== undefined);
    const rest = visible.filter((a) => a.display === undefined);
    return (
      <div className="inline-flex flex-nowrap items-center gap-1 justify-end whitespace-nowrap">
        {inline.map((a) => (
          <RowActionButton key={a.id} row={row} action={a} compact={compact} small={small} />
        ))}
        {rest.length > 0 && <RowActionsKebab row={row} actions={rest} />}
      </div>
    );
  }
  if (rowIsLink) {
    return (
      <div className="inline-flex items-center justify-end">
        <RowActionsKebab row={row} actions={visible} />
      </div>
    );
  }
  const primary = primaryRowAction(visible);
  const rest = visible.filter((a) => a.id !== primary?.id);
  return (
    <div className="inline-flex flex-nowrap items-center gap-1 justify-end whitespace-nowrap">
      {primary !== undefined && <RowActionButton row={row} action={primary} asLink />}
      {rest.length > 0 && <RowActionsKebab row={row} actions={rest} />}
    </div>
  );
}

// The base item dims everything when disabled; with a reason only the label dims, so the reason stays readable.
function MenuItemWithReason({
  label,
  reason,
  icon,
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<typeof DropdownMenuItem>, "children" | "title"> & {
  readonly label: string;
  readonly reason: string | undefined;
  readonly icon?: ReactNode;
}): ReactNode {
  if (reason === undefined || props.disabled !== true) {
    return (
      <DropdownMenuItem className={className} {...props}>
        {icon}
        {label}
      </DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuItem
      className={cn(
        "flex-col items-start gap-0.5 max-w-[18rem] data-[disabled]:opacity-100",
        className,
      )}
      title={reason}
      {...props}
    >
      <span className="flex items-center gap-2 opacity-50">
        {icon}
        {label}
      </span>
      <span className="block text-xs text-muted-foreground whitespace-normal">{reason}</span>
    </DropdownMenuItem>
  );
}

function RowActionMenuIcon({ icon }: { readonly icon: DataTableRowAction["icon"] }): ReactNode {
  const resolvedIcon = actionIconFor(icon);
  return resolvedIcon === undefined ? null : <Icon name={resolvedIcon} className="size-4" />;
}

// A disabled button takes no pointer events, so the tooltip sits on a wrapper; the sr-only copy is the button's accessible description.
function DisabledReasonTip({
  reason,
  id,
  children,
}: {
  readonly reason: string | undefined;
  readonly id: string;
  readonly children: ReactNode;
}): ReactNode {
  if (reason === undefined) return children;
  return (
    <span title={reason} className="inline-flex">
      <span id={id} className="sr-only">
        {reason}
      </span>
      {children}
    </span>
  );
}

// Shared trigger state between inline button + kebab item: busy flag
// (while the async onTrigger runs) + confirm-pending action. Both
// sub-components had duplicated the same state block in parallel to the
// confirm dialog render logic; the hook consolidates that.

function useRowActionTrigger(row: ListRowViewModel) {
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const t = useTranslation();
  const triggerNow = async (action: DataTableRowAction): Promise<void> => {
    setBusy(true);
    try {
      await action.onTrigger(row);
    } catch (e) {
      // Surface instead of swallow: a swallowed write error looked like
      // "nothing happened" to the user (prod bug 2026-06-07).
      const dispatcherError = e instanceof WriteFailedError ? e.dispatcherError : undefined;
      const docsUrl = dispatcherError?.docsUrl;
      const requestId = dispatcherError?.requestId;
      toast({
        title: t("kumiko.rowAction.failed"),
        description: e instanceof Error ? e.message : String(e),
        variant: "bad",
        ...(docsUrl !== undefined && { docsUrl }),
        ...(requestId !== undefined && { requestId }),
      });
    } finally {
      setBusy(false);
    }
  };
  return { busy, triggerNow };
}

// An icon-only form without a resolvable icon would render an empty button.
// `compact` is the narrow card layout, where "responsive" collapses to its icon.
function effectiveRowActionDisplay(
  display: RowActionDisplay | undefined,
  hasIcon: boolean,
  compact: boolean,
  keepsLabel: boolean,
): Exclude<RowActionDisplay, "responsive"> | undefined {
  if (display === "responsive") return hasIcon && compact && !keepsLabel ? "icon" : "button";
  if (display === "icon" && !hasIcon) return "link";
  return display;
}

type RowActionLook = {
  readonly isActive: boolean;
  readonly isSoftAiButton: boolean;
  readonly isOutlinedIcon: boolean;
  readonly isBorderedButton: boolean;
  readonly linkLike: boolean;
};

function inactiveVariantClass(action: DataTableRowAction, look: RowActionLook): string {
  if (look.isSoftAiButton) {
    return "border border-transparent bg-primary/10 text-primary hover:bg-primary/15";
  }
  if (look.isOutlinedIcon) {
    return "rounded-md border border-border-strong bg-card text-foreground hover:bg-accent";
  }
  if (look.isBorderedButton) {
    if (action.style === "primary") {
      return "border border-transparent bg-primary text-primary-foreground hover:bg-primary/90";
    }
    if (action.style === "danger") {
      return "border border-destructive/40 bg-card text-destructive hover:bg-destructive/10";
    }
    return "border border-border-strong bg-card text-foreground hover:bg-accent";
  }
  if (action.style === "danger") return "text-destructive hover:bg-destructive/10";
  if (look.linkLike) return "font-medium text-primary hover:bg-muted";
  if (action.style === "primary") return "text-primary hover:bg-primary/10";
  return "text-foreground hover:bg-accent";
}

function rowActionVariantClass(action: DataTableRowAction, look: RowActionLook): string {
  if (!look.isActive) return inactiveVariantClass(action, look);
  return action.activeStyle === "danger"
    ? "border border-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90"
    : "border border-primary bg-accent text-primary hover:bg-accent";
}

function rowActionShapeClass(shape: {
  readonly isSoftAiButton: boolean;
  readonly isBorderedButton: boolean;
  readonly linkLike: boolean;
  readonly small: boolean;
}): string {
  if (shape.isSoftAiButton) return "h-[26px] rounded-md px-2.5 text-[12.5px] font-semibold";
  if (shape.isBorderedButton) {
    return shape.small
      ? cn("rounded-md font-medium", COMPACT_TAP_CLASSES)
      : "h-8 rounded-md px-3 font-medium max-md:h-11";
  }
  if (shape.linkLike) {
    return shape.small
      ? "h-8 rounded-md px-0 text-[13px] font-medium"
      : "h-7 rounded-md px-2.5 max-md:h-11";
  }
  return "h-8 rounded-sm max-md:h-11";
}
function RowActionButton({
  row,
  action,
  iconOnly = false,
  asLink = false,
  compact = false,
  small = false,
}: {
  readonly row: ListRowViewModel;
  readonly action: DataTableRowAction;
  readonly asLink?: boolean;
  readonly compact?: boolean;
  readonly small?: boolean;
  /** Group-level collapse (see `shouldRenderActionsIconOnly`) — only takes
   *  effect when this action actually resolved an icon. */
  readonly iconOnly?: boolean;
}): ReactNode {
  const { busy, triggerNow } = useRowActionTrigger(row);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const resolvedIcon = actionIconFor(action.icon);
  const resolvedDisplay = effectiveRowActionDisplay(
    action.display,
    resolvedIcon !== undefined,
    compact,
    isSoftAiAction(action, resolvedIcon),
  );
  const display = resolvedDisplay;
  if (display === "text") {
    return (
      <span
        data-testid={`row-${row.id}-action-${action.id}`}
        className={cn("px-2.5 text-muted-foreground", small ? "text-[13px]" : "text-sm")}
      >
        {action.label}
      </span>
    );
  }
  const isBorderedButton = display === "button";
  const isSoftAiButton = isBorderedButton && isSoftAiAction(action, resolvedIcon);
  const showIconOnly =
    display === "icon" || (display === undefined && iconOnly && resolvedIcon !== undefined);
  const linkLike = display === "link" || (display === undefined && asLink);

  const isOutlinedIcon = display === "icon" && action.style === "secondary";
  const isDisabled = action.isDisabled?.(row) === true;
  const disabledReason = isDisabled ? disabledReasonOf(action, row) : undefined;
  const reasonId = `row-${row.id}-action-${action.id}-reason`;
  const pressable = action.isActive !== undefined;
  const isActive = action.isActive?.(row) === true;

  const variantClass = rowActionVariantClass(action, {
    isActive,
    isSoftAiButton,
    isOutlinedIcon,
    isBorderedButton,
    linkLike,
  });
  const shapeClass = rowActionShapeClass({ isSoftAiButton, isBorderedButton, linkLike, small });

  return (
    <>
      <DisabledReasonTip reason={disabledReason} id={reasonId}>
        <button
          type="button"
          data-testid={`row-${row.id}-action-${action.id}`}
          disabled={busy || isDisabled}
          {...(disabledReason !== undefined && { "aria-describedby": reasonId })}
          {...(pressable && { "aria-pressed": isActive })}
          {...(showIconOnly && { "aria-label": action.label, title: action.label })}
          onClick={(e) => {
            e.stopPropagation();
            if (needsActionConfirm(action)) {
              setConfirmOpen(true);
            } else {
              void triggerNow(action);
            }
          }}
          className={cn(
            "inline-flex items-center justify-center gap-1.5 text-sm",
            shapeClass,
            showIconOnly ? "w-8 max-md:w-11" : !linkLike && !isBorderedButton && "px-2",
            "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            isActive
              ? "disabled:pointer-events-none"
              : "disabled:opacity-50 disabled:pointer-events-none",
            variantClass,
          )}
        >
          {busy ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : resolvedIcon === undefined || (linkLike && !showIconOnly) ? (
            action.label
          ) : showIconOnly ? (
            <Icon name={resolvedIcon} className="size-4" />
          ) : (
            <>
              <Icon name={resolvedIcon} className="size-4" />
              {action.label}
            </>
          )}
        </button>
      </DisabledReasonTip>
      <DefaultDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={
          action.confirmTitle !== undefined ? confirmTextOf(action.confirmTitle, row) : action.label
        }
        {...(action.confirm !== undefined && { description: confirmTextOf(action.confirm, row) })}
        confirmLabel={action.confirmLabel ?? action.label}
        {...(action.style === "danger" && { variant: "danger" as const })}
        onConfirm={() => triggerNow(action)}
        {...(action.typeToConfirm !== undefined && { typeToConfirm: action.typeToConfirm(row) })}
        testId={`row-${row.id}-action-${action.id}-dialog`}
      />
    </>
  );
}

// Kebab dropdown for >2 actions, one inline confirm dialog per item like
// the inline-button path. Menu is controlled so it closes explicitly on
// select, instead of relying on Radix's auto-close, which preventDefault
// below blocks.
function RowActionsKebab({
  row,
  actions,
}: {
  readonly row: ListRowViewModel;
  readonly actions: readonly DataTableRowAction[];
}): ReactNode {
  const { triggerNow } = useRowActionTrigger(row);
  const t = useTranslation();
  const [pendingConfirm, setPendingConfirm] = useState<DataTableRowAction | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t("kumiko.list.row-actions.more")}
            data-testid={`row-${row.id}-actions-menu`}
            className={cn(
              "inline-flex size-7 items-center justify-center rounded-md max-md:size-11",
              "hover:bg-accent text-muted-foreground hover:text-foreground",
              "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            )}
          >
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="shadow-lg min-w-[12rem]"
          // Radix refocuses the trigger after the exit animation, which by then sits behind the confirm dialog's aria-hidden.
          onCloseAutoFocus={(e) => {
            if (pendingConfirm !== null) e.preventDefault();
          }}
        >
          {actions.map((action) => (
            <MenuItemWithReason
              key={action.id}
              data-testid={`row-${row.id}-action-${action.id}`}
              disabled={action.isDisabled?.(row) === true}
              onSelect={(e) => {
                e.preventDefault();
                setMenuOpen(false);
                if (needsActionConfirm(action)) {
                  setPendingConfirm(action);
                } else {
                  void triggerNow(action);
                }
              }}
              className={cn(action.style === "danger" && "text-destructive focus:text-destructive")}
              label={action.label}
              reason={menuDisabledReason(action, row)}
              icon={<RowActionMenuIcon icon={action.icon} />}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {pendingConfirm !== null && (
        <DefaultDialog
          open={true}
          onOpenChange={(open) => {
            if (!open) setPendingConfirm(null);
          }}
          title={
            pendingConfirm.confirmTitle !== undefined
              ? confirmTextOf(pendingConfirm.confirmTitle, row)
              : pendingConfirm.label
          }
          {...(pendingConfirm.confirm !== undefined && {
            description: confirmTextOf(pendingConfirm.confirm, row),
          })}
          confirmLabel={pendingConfirm.confirmLabel ?? pendingConfirm.label}
          {...(pendingConfirm.style === "danger" && { variant: "danger" as const })}
          onConfirm={async () => {
            const action = pendingConfirm;
            setPendingConfirm(null);
            await triggerNow(action);
          }}
          {...(pendingConfirm.typeToConfirm !== undefined && {
            typeToConfirm: pendingConfirm.typeToConfirm(row),
          })}
          testId={`row-${row.id}-action-${pendingConfirm.id}-dialog`}
        />
      )}
    </>
  );
}

// Header/row-actions overflow menu: the trigger carries the classes of a
// secondary icon Button so it matches neighbouring icon buttons, including
// the 44 px touch size on phones. Generic ActionMenuItemSpec items instead of
// the DataTableRowAction schema (callers own confirm/danger handling per item).
export function ActionOverflowMenu({
  items,
  label,
  triggerLabel,
  testId,
}: ActionOverflowMenuProps): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <UiButton
          type="button"
          variant="outline"
          size={triggerLabel === undefined ? "icon" : "sm"}
          className={SECONDARY_BUTTON_EXTRA_CLASSES}
          aria-label={label}
          data-testid={testId ?? "action-overflow-menu-trigger"}
        >
          {triggerLabel === undefined ? (
            <MoreHorizontal className="size-4" aria-hidden="true" />
          ) : (
            <>
              <Plus className="size-4" aria-hidden="true" />
              {triggerLabel}
              <ChevronDown className="size-3" aria-hidden="true" />
            </>
          )}
        </UiButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item: ActionMenuItemSpec) => {
          const resolvedIcon = actionIconFor(item.icon);
          return (
            <MenuItemWithReason
              key={item.id}
              data-testid={item.testId ?? `${testId ?? "action-overflow-menu"}-item-${item.id}`}
              disabled={item.disabled === true}
              onSelect={(e) => {
                e.preventDefault();
                setOpen(false);
                item.onSelect();
              }}
              className={cn(item.variant === "danger" && "text-destructive focus:text-destructive")}
              label={item.label}
              reason={item.disabledReason}
              icon={
                resolvedIcon !== undefined ? (
                  <Icon name={resolvedIcon} className="size-4" />
                ) : undefined
              }
            />
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
