import type { TargetRef, TreeAction } from "@cosmicdrift/kumiko-framework/engine";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { rendererWarn } from "../../dev-console.ts";
import type { NavNode } from "../../headless/index.ts";
import { lastSegment, useTranslation } from "../../index.ts";
import { KumikoLink } from "../app/nav.tsx";
import { NAV_ICONS } from "../icons.tsx";
import { cn } from "../lib/cn.ts";
import { NAV_ICON_LOOKUP } from "./nav-leading-icon.tsx";
import { useShellNavStyle } from "./shell-style.tsx";
import { useDispatchTarget } from "./target-resolver-stub.tsx";

// If the label contains a dot, pass it through t(): the bundle translates
// the key; otherwise the key remains visible as a reminder of a missing
// translation. Literal string labels are left unchanged.
export function navLabel(t: ReturnType<typeof useTranslation>, raw: string): string {
  return raw.includes(".") ? t(raw) : raw;
}

export const PLUS_BUTTON_CLASS =
  "flex size-5 items-center justify-center rounded-md text-sidebar-muted";

const PLAIN_PLUS_REVEAL_CLASS =
  "opacity-0 group-hover/menu-item:opacity-100 group-hover/menu-sub-item:opacity-100 group-focus-within/menu-item:opacity-100 group-focus-within/menu-sub-item:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100";

// Action icon lookup: registered NAV_ICONS key → Lucide icon, otherwise the
// raw string as text (provider convention, no boot-fail on an unknown key).
function ActionGlyph({ icon }: { readonly icon: string }): ReactNode {
  const Icon = Object.hasOwn(NAV_ICONS, icon) ? NAV_ICON_LOOKUP[icon] : undefined;
  if (Icon !== undefined) return <Icon aria-hidden className="size-3.5" />;
  return (
    <span aria-hidden className="text-xs">
      {icon}
    </span>
  );
}

// Boot validates screen XOR target for NavDefinition actions, but a
// provider-emitted TreeNode reaches here without going through boot — warn
// once per label instead of rendering a dead button.
const warnedTreeActionLabels = new Set<string>();

function warnTreeActionMisconfigured(label: string, problem: string): void {
  const key = `${label}:${problem}`;
  // skip: already warned for this label and problem — suppresses the repeat, not the warning itself.
  if (warnedTreeActionLabels.has(key)) return;
  warnedTreeActionLabels.add(key);
  rendererWarn(`[kumiko] Nav action "${label}" ${problem}`);
}

export function screenRoute(workspaceId: string | undefined, screen: string) {
  return { ...(workspaceId !== undefined && { workspaceId }), screenId: lastSegment(screen) };
}

// An action button carries screen XOR target (see TreeAction) — `screen`
// renders a KumikoLink to the route, `target` a dispatch button. Same
// classes/size either way, only the element changes.
export function TreeActionControl({
  action,
  ariaLabel,
  className,
  dispatch,
  workspaceId,
  children,
}: {
  readonly action: TreeAction;
  readonly ariaLabel: string;
  readonly className: string;
  readonly dispatch: (target: TargetRef) => void;
  readonly workspaceId: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  // Authored actions are typed screen-XOR-target, but schemas can arrive
  // untyped over the wire — read both fields to stay defensive at runtime.
  const { screen, target }: { readonly screen?: string; readonly target?: TargetRef } = action;
  if (screen !== undefined && target !== undefined) {
    warnTreeActionMisconfigured(
      action.label,
      'has both "screen" and "target" set — using "screen", "target" is ignored.',
    );
  }
  if (screen !== undefined) {
    return (
      <KumikoLink
        to={screenRoute(workspaceId, screen)}
        aria-label={ariaLabel}
        className={className}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </KumikoLink>
    );
  }
  if (target !== undefined) {
    return (
      <button
        type="button"
        aria-label={ariaLabel}
        className={className}
        onClick={(e) => {
          e.stopPropagation();
          dispatch(target);
        }}
      >
        {children}
      </button>
    );
  }
  warnTreeActionMisconfigured(
    action.label,
    'has neither "screen" nor "target" set — it will not render.',
  );
  return null;
}

// Hover-actions + the "+" affordance, positioned absolute right.
// createAction is persistent (a user-visible "+"), the other actions only
// show on hover. stopPropagation so the row click (toggle/dispatch) doesn't
// also fire. `expandable` comes from useNavNodeState (s.expandable) instead
// of being re-derived here — a node without a chevron doesn't need the
// right-7 gap, otherwise the "+" hangs 28px off the edge.
export function NodeActions({
  node,
  expandable,
  workspaceId,
}: {
  readonly node: NavNode;
  readonly expandable: boolean;
  readonly workspaceId: string | undefined;
}): ReactNode {
  const dispatch = useDispatchTarget();
  const t = useTranslation();
  const plain = useShellNavStyle() === "plain";
  const create = node.createAction;
  const actions = node.actions ?? [];
  if (create === undefined && actions.length === 0) return null;
  const btn = `${PLUS_BUTTON_CLASS} hover:bg-sidebar-accent hover:text-sidebar-accent-foreground`;
  const hover =
    "opacity-0 group-hover/menu-item:opacity-100 group-hover/menu-sub-item:opacity-100 group-focus-within/menu-item:opacity-100";
  return (
    <div
      className={cn("absolute top-1 flex items-center gap-0.5", expandable ? "right-7" : "right-1")}
    >
      {create !== undefined && (
        <TreeActionControl
          action={create}
          ariaLabel={navLabel(t, create.label)}
          className={cn(btn, plain && PLAIN_PLUS_REVEAL_CLASS)}
          dispatch={dispatch}
          workspaceId={workspaceId}
        >
          <Plus className="size-3.5" />
        </TreeActionControl>
      )}
      {actions.map((a: TreeAction) => (
        <TreeActionControl
          key={a.label}
          action={a}
          ariaLabel={navLabel(t, a.label)}
          className={cn(btn, hover)}
          dispatch={dispatch}
          workspaceId={workspaceId}
        >
          <ActionGlyph icon={a.icon} />
        </TreeActionControl>
      ))}
    </div>
  );
}
