import { resolveActionIntent } from "@cosmicdrift/kumiko-types/action-intent";
import { type ComponentProps, isValidElement, type ReactNode } from "react";
import { needsActionConfirm } from "../components/render-edit-action-button.tsx";
import {
  type ToolbarActionButton,
  ToolbarActionView,
} from "../components/render-list-toolbar-action.tsx";
import type { ButtonProps, InputProps } from "../primitives.tsx";
import { showNativeConfirm } from "./confirm.ts";
import type { Translate } from "./data-table-text.ts";
import { type HeaderButtonSpec, type HeaderSearchSpec, searchHintOf } from "./header-bridge.ts";
import { CREATE_BUTTON_KEY } from "./header-spec.ts";
import { flattenChildren } from "./layout-helpers.tsx";

// The neutral list names its create button by this test id; there is no other marker on it.
const LIST_CREATE_TEST_ID = "render-list-create";

export type CreateAction = {
  readonly label: string;
  readonly run: () => void | Promise<void>;
  readonly disabled: boolean;
  /** Why the action is disabled; spoken after the label. */
  readonly disabledReason?: string;
  /** False for a main action that does not create: a plus would say the wrong thing. */
  readonly plus?: false;
  readonly iconKey?: string;
  /** What else the list creates; the floating button then opens a choice. */
  readonly more?: readonly CreateAction[];
};

/** The label a screen reader gets: the action's own, plus why it is disabled. */
export function createLabelOf(create: CreateAction): string {
  return create.disabledReason === undefined
    ? create.label
    : `${create.label}, ${create.disabledReason}`;
}

type ToolbarActionProps = ComponentProps<typeof ToolbarActionView>;

// A confirm dialog, its busy state and its error banner live in ToolbarActionView, so such an action stays in the list.
function isCreate({ action }: ToolbarActionProps): boolean {
  return resolveActionIntent(action) === "create" || action.icon === "plus";
}

function isLiftable(props: ToolbarActionProps): boolean {
  const { action } = props;
  return (
    (isCreate(props) || action.style === "primary") &&
    !needsActionConfirm(action) &&
    action.typeToConfirm === undefined
  );
}

function createActionOf(node: ReactNode): CreateAction | undefined {
  if (isValidElement<ToolbarActionProps>(node) && node.type === ToolbarActionView) {
    if (!isLiftable(node.props)) return undefined;
    const { action } = node.props;
    return {
      label: action.label,
      run: action.onTrigger,
      disabled: action.disabled === true,
      ...(!isCreate(node.props) && { plus: false as const }),
      ...(action.icon !== undefined && { iconKey: action.icon }),
    };
  }
  if (isValidElement<ButtonProps>(node) && node.props.testId === LIST_CREATE_TEST_ID) {
    const { ariaLabel, children, onClick, disabled, loading, disabledReason } = node.props;
    const label = ariaLabel ?? (typeof children === "string" ? children : undefined);
    if (onClick === undefined || label === undefined) return undefined;
    return {
      label,
      run: onClick,
      disabled: disabled === true || loading === true,
      ...(disabledReason !== undefined && { disabledReason }),
    };
  }
  return undefined;
}

/** Takes the list's main action (create, else the primary one) out of the toolbar's end slot; what is left stays in the list. */
export function splitCreateAction(toolbarEnd: ReactNode): {
  readonly create: CreateAction | undefined;
  readonly rest: readonly ReactNode[];
} {
  const nodes = flattenChildren(toolbarEnd);
  const lifted = nodes.map(createActionOf);
  const creating = lifted.findIndex((action) => action !== undefined && action.plus !== false);
  const main = creating >= 0 ? creating : lifted.findIndex((action) => action !== undefined);
  return { create: lifted[main], rest: nodes.filter((_, index) => index !== main) };
}

/** Like `splitCreateAction`, with every further create action behind the first one. */
export function splitCreateActions(toolbarEnd: ReactNode): ReturnType<typeof splitCreateAction> {
  const { create, rest } = splitCreateAction(toolbarEnd);
  if (create === undefined || create.plus === false) return { create, rest };
  const more: CreateAction[] = [];
  let left = rest;
  for (;;) {
    const next = splitCreateAction(left);
    if (next.create === undefined || next.create.plus === false) break;
    more.push(next.create);
    left = next.rest;
  }
  return { create: more.length === 0 ? create : { ...create, more }, rest: left };
}

/** Takes the toolbar's other actions out for the "more" menu. */
export function splitMenuActions(nodes: readonly ReactNode[]): {
  readonly menuActions: readonly ToolbarActionButton[];
  readonly rest: readonly ReactNode[];
} {
  const menuActions: ToolbarActionButton[] = [];
  const rest: ReactNode[] = [];
  for (const node of nodes) {
    if (isValidElement<ToolbarActionProps>(node) && node.type === ToolbarActionView) {
      menuActions.push(node.props.action);
    } else {
      rest.push(node);
    }
  }
  return { menuActions, rest };
}

/** Runs a toolbar action like a row action: a confirm dialog first where the action asks for one. */
export function runToolbarAction(
  action: ToolbarActionButton,
  t: Translate,
  reportFailure: (error: unknown) => void,
): void {
  const run = (): void => {
    try {
      void Promise.resolve(action.onTrigger()).catch(reportFailure);
    } catch (error) {
      reportFailure(error);
    }
  };
  if (action.typeToConfirm === undefined && !needsActionConfirm(action)) {
    run();
    return;
  }
  showNativeConfirm(
    {
      title: action.confirmTitle ?? action.label,
      message: action.confirm,
      confirmLabel: action.confirmLabel ?? action.label,
      destructive: action.style === "danger",
      typeToConfirm: action.typeToConfirm,
      onConfirm: run,
    },
    t,
  );
}

export function runCreateAction(
  create: CreateAction,
  reportFailure: (error: unknown) => void,
): void {
  try {
    void Promise.resolve(create.run()).catch(reportFailure);
  } catch (error) {
    reportFailure(error);
  }
}

/** The header button of a create action; its label is the action's own. */
export function createButtonSpec(
  create: CreateAction,
  reportFailure: (error: unknown) => void,
  /** The button shows its label instead of a plus. */
  named = false,
): HeaderButtonSpec {
  return {
    key: CREATE_BUTTON_KEY,
    label: createLabelOf(create),
    ...(!named && create.plus !== false && { symbol: "plus" as const, iconKey: "plus" }),
    disabled: create.disabled,
    onPress: () => runCreateAction(create, reportFailure),
  };
}

/** What the list's search input holds right now; empty without one. */
export function searchTextOf(toolbarStart: ReactNode): string {
  if (!isValidElement<InputProps>(toolbarStart)) return "";
  const input = toolbarStart.props;
  return input.kind === "text" ? input.value.trim() : "";
}

/** The value, change handler and hint of the list's search input, to hand to the system search field. */
export function searchSpecOf(toolbarStart: ReactNode): HeaderSearchSpec | undefined {
  if (!isValidElement<InputProps>(toolbarStart)) return undefined;
  const input = toolbarStart.props;
  if (input.kind !== "text") return undefined;
  return {
    placeholder: input.placeholder === undefined ? undefined : searchHintOf(input.placeholder),
    onChangeText: input.onChange,
  };
}
