import { MoreHorizontal } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { type ActionMenuItemSpec, useTranslation } from "../../index.ts";
import { useKeyDown } from "../hooks/use-key-down.ts";
import { Icon, NAV_ICONS } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { isOnlyPinnedHeaderActions } from "./header-action-pinned.tsx";
import { HeaderOverflowMenuContext, headerOverflowMenuItemClass } from "./header-overflow-menu.ts";
import { NotificationBell } from "./notification-bell.tsx";

// A hand-rolled menu instead of Radix DropdownMenu: app headerActions are opaque
// nodes with their own popovers, and the panel stays mounted while closed so their
// effects (shortcut listeners) keep running.
const MENU_ITEM_SELECTOR = '[role="menuitem"]:not(:disabled)';

export function foldsIntoOverflow(
  overflowItems: readonly ActionMenuItemSpec[],
  headerActions: ReactNode,
): boolean {
  if (overflowItems.length > 0) return true;
  return headerActions !== undefined && !isOnlyPinnedHeaderActions(headerActions);
}

function HeaderOverflowItem({
  item,
  onClose,
}: {
  readonly item: ActionMenuItemSpec;
  readonly onClose: () => void;
}): ReactNode {
  // The base item dims everything when disabled; with a reason only the label dims, so the reason stays readable.
  const reason = item.disabled === true ? item.disabledReason : undefined;
  return (
    <button
      type="button"
      role="menuitem"
      disabled={item.disabled === true}
      data-testid={item.testId ?? `shell-header-overflow-item-${item.id}`}
      onClick={() => {
        onClose();
        item.onSelect();
      }}
      className={cn(
        headerOverflowMenuItemClass,
        item.variant === "danger" && "text-destructive",
        reason !== undefined && "disabled:opacity-100",
      )}
    >
      {item.icon !== undefined && Object.hasOwn(NAV_ICONS, item.icon) && (
        <Icon
          name={item.icon}
          className={cn("size-4 shrink-0", reason !== undefined && "opacity-50")}
        />
      )}
      {reason === undefined ? (
        item.label
      ) : (
        <span className="flex min-w-0 flex-col items-start text-left">
          <span className="opacity-50">{item.label}</span>
          <span className="text-xs text-muted-foreground">{reason}</span>
        </span>
      )}
    </button>
  );
}

// The index the focus moves to, wrapping at both ends.
function menuIndexAfterKey(key: string, current: number, count: number): number {
  const last = count - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  if (key === "ArrowDown") return current >= last ? 0 : current + 1;
  return current <= 0 ? last : current - 1;
}

export function HeaderOverflow({
  items,
  headerActions,
  bellScreenQns,
}: {
  readonly items: readonly ActionMenuItemSpec[];
  readonly headerActions: ReactNode;
  readonly bellScreenQns?: ReadonlySet<string>;
}): ReactNode {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>(MENU_ITEM_SELECTOR)?.focus();
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  useKeyDown(
    (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    },
    { enabled: open },
  );

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    // Opaque app headerActions (inputs, plain buttons) keep native Tab/arrow behaviour.
    if (
      !(event.target instanceof HTMLElement) ||
      event.target.getAttribute("role") !== "menuitem"
    ) {
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const menuItems = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR) ?? [],
    );
    if (menuItems.length === 0) return;
    const current = menuItems.indexOf(document.activeElement as HTMLElement);
    const next = menuIndexAfterKey(event.key, current, menuItems.length);
    event.preventDefault();
    menuItems[next]?.focus();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={t("kumiko.page-header.actions")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="shell-header-overflow-trigger"
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border border-input bg-background text-foreground shadow-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <MoreHorizontal className="size-4" aria-hidden="true" />
      </button>
      <div
        ref={panelRef}
        id={panelId}
        role="menu"
        tabIndex={-1}
        aria-label={t("kumiko.page-header.actions")}
        hidden={!open}
        onKeyDown={onPanelKeyDown}
        data-testid="shell-header-overflow"
        // An app action may draw nothing; styles.css then drops the trigger of the empty menu.
        {...(items.length === 0 && bellScreenQns === undefined && { "data-actions-only": true })}
        className="absolute right-2 top-full z-30 mt-1 w-max min-w-[8rem] max-w-[calc(100vw-1rem)] rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        {bellScreenQns !== undefined && (
          <>
            <NotificationBell
              screenQns={bellScreenQns}
              menuEntry={{ anchorRef: triggerRef, onSelect: () => setOpen(false) }}
            />
            {foldsIntoOverflow(items, headerActions) && (
              <hr className="-mx-1 my-1 border-t border-border" />
            )}
          </>
        )}
        {items.length > 0 && (
          <div className="flex flex-col">
            {items.map((item) => (
              <HeaderOverflowItem key={item.id} item={item} onClose={() => setOpen(false)} />
            ))}
          </div>
        )}
        {items.length > 0 && foldsIntoOverflow([], headerActions) && (
          <hr className="-mx-1 my-1 border-t border-border" />
        )}
        {headerActions !== undefined && (
          // Clicks bubble up from the app's own buttons (keyboard activation fires click
          // too); closing here keeps the panel from staying open behind a dialog it opened.
          // biome-ignore lint/a11y/noStaticElementInteractions: same, not an interactive target itself
          <div
            role="presentation"
            data-kumiko-layout="header-actions"
            // Stacks direct children only; app wrappers opt in via HeaderActionGroup instead of
            // being restyled through a child selector that reaches into their markup.
            className="flex flex-col items-stretch gap-1"
            onClick={() => setOpen(false)}
          >
            <HeaderOverflowMenuContext.Provider value={true}>
              {headerActions}
            </HeaderOverflowMenuContext.Provider>
          </div>
        )}
      </div>
    </>
  );
}
