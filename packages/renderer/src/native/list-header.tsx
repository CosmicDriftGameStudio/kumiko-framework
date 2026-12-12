import { resolveActionIntent } from "@cosmicdrift/kumiko-types/action-intent";
import { type ComponentProps, isValidElement, type ReactNode } from "react";
import { Alert, Platform } from "react-native";
import { needsActionConfirm } from "../components/render-edit-action-button.tsx";
import {
  type ToolbarActionButton,
  ToolbarActionView,
} from "../components/render-list-toolbar-action.tsx";
import type { ButtonProps, InputProps } from "../primitives.tsx";
import { showAndroidDialog } from "./android-dialog.tsx";
import type { Translate } from "./data-table-text.ts";
import { type HeaderButtonSpec, type HeaderSearchSpec, searchHintOf } from "./header-bridge.ts";
import { flattenChildren } from "./layout-helpers.tsx";

// The neutral list names its create button by this test id; there is no other marker on it.
const LIST_CREATE_TEST_ID = "render-list-create";

export type CreateAction = {
  readonly label: string;
  readonly run: () => void | Promise<void>;
  readonly disabled: boolean;
  /** Why the action is disabled; spoken after the label. */
  readonly disabledReason?: string;
};

/** The label a screen reader gets: the action's own, plus why it is disabled. */
export function createLabelOf(create: CreateAction): string {
  return create.disabledReason === undefined
    ? create.label
    : `${create.label}, ${create.disabledReason}`;
}

type ToolbarActionProps = ComponentProps<typeof ToolbarActionView>;

// A confirm dialog, its busy state and its error banner live in ToolbarActionView, so such an action stays in the list.
function isLiftableCreate({ action }: ToolbarActionProps): boolean {
  return (
    (resolveActionIntent(action) === "create" || action.icon === "plus") &&
    !needsActionConfirm(action) &&
    action.typeToConfirm === undefined
  );
}

function createActionOf(node: ReactNode): CreateAction | undefined {
  if (isValidElement<ToolbarActionProps>(node) && node.type === ToolbarActionView) {
    if (!isLiftableCreate(node.props)) return undefined;
    const { action } = node.props;
    return { label: action.label, run: action.onTrigger, disabled: action.disabled === true };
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

/** Takes the create action out of the toolbar's end slot; what is left stays in the list. */
export function splitCreateAction(toolbarEnd: ReactNode): {
  readonly create: CreateAction | undefined;
  readonly rest: readonly ReactNode[];
} {
  let create: CreateAction | undefined;
  const rest: ReactNode[] = [];
  for (const node of flattenChildren(toolbarEnd)) {
    const lifted = create === undefined ? createActionOf(node) : undefined;
    if (lifted === undefined) rest.push(node);
    else create = lifted;
  }
  return { create, rest };
}

/** Takes the toolbar's other actions out for the "more" menu; one that needs a typed confirmation stays in the list. */
export function splitMenuActions(nodes: readonly ReactNode[]): {
  readonly menuActions: readonly ToolbarActionButton[];
  readonly rest: readonly ReactNode[];
} {
  const menuActions: ToolbarActionButton[] = [];
  const rest: ReactNode[] = [];
  for (const node of nodes) {
    if (
      isValidElement<ToolbarActionProps>(node) &&
      node.type === ToolbarActionView &&
      node.props.action.typeToConfirm === undefined
    ) {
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
  if (!needsActionConfirm(action)) {
    run();
    return;
  }
  const buttons = [
    { text: t("kumiko.dialog.cancel"), style: "cancel" },
    {
      text: action.confirmLabel ?? action.label,
      style: action.style === "danger" ? "destructive" : "default",
      onPress: run,
    },
  ] as const;
  const title = action.confirmTitle ?? action.label;
  if (Platform.OS === "android") showAndroidDialog({ title, message: action.confirm, buttons });
  else Alert.alert(title, action.confirm, [...buttons]);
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
): HeaderButtonSpec {
  return {
    key: "create",
    label: createLabelOf(create),
    symbol: "plus",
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
