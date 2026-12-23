import type {
  ListRowAction,
  RelatedListToolbarAction,
  RowI18nRef,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { resolveActionIcon } from "@cosmicdrift/kumiko-types/action-icon";
import type { IconKey } from "@cosmicdrift/kumiko-types/nav-icon";
import type { ToolbarActionButton } from "../components/render-list.tsx";
import type { Translate } from "../headless/index.ts";

type AnyAction = ListRowAction | RelatedListToolbarAction;
type ActionText = string | RowI18nRef;
type ConfirmableAction = Exclude<
  AnyAction,
  { readonly kind: "navigate" | "drawer" | "download" | "exportCsv" }
>;

// Only an action that acts at once asks on `style: "danger"`: the form a navigate or drawer action
// opens is already the confirmation, and a download changes nothing.
export function isConfirmableAction<TAction extends AnyAction>(
  action: TAction,
): action is Extract<TAction, ConfirmableAction> {
  return (
    action.kind === undefined || action.kind === "writeHandler" || action.kind === "clientAction"
  );
}

export function actionIconOf(action: AnyAction): IconKey | undefined {
  const fallback =
    action.kind === "download" || action.kind === "exportCsv" ? "download" : undefined;
  return resolveActionIcon(action.id, action.icon) ?? fallback;
}

function rowParamText(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join(", ");
  return value === undefined || value === null ? "" : String(value);
}

export function resolveRowText(
  text: string | RowI18nRef,
  translate: Translate,
  values: Readonly<Record<string, unknown>>,
): string {
  if (typeof text === "string") return translate(text);
  const params = Object.fromEntries(
    Object.entries(text.params).map(([name, field]) => [name, rowParamText(values[field])]),
  );
  return translate(text.key, params);
}

/** What every built action shares, whether it sits in a row, a header, a section or a toolbar. */
export function actionFace(action: AnyAction, label: string, icon: IconKey | undefined) {
  return {
    id: action.id,
    label,
    ...(action.style !== undefined && { style: action.style }),
    ...("display" in action && action.display !== undefined && { display: action.display }),
    ...(icon !== undefined && { icon }),
    ...(!isConfirmableAction(action) && { confirmRequired: false as const }),
  };
}

/** The confirm dialog texts; `text` resolves one text for the action's place (a list row resolves it per row). */
export function actionConfirm<TText>(
  action: ConfirmableAction,
  translate: Translate,
  text: (text: ActionText) => TText,
) {
  return {
    ...(action.confirm !== undefined && { confirm: text(action.confirm) }),
    ...(action.confirmLabel !== undefined && { confirmLabel: translate(action.confirmLabel) }),
    ...(action.confirmTitle !== undefined && { confirmTitle: text(action.confirmTitle) }),
  };
}

export function toolbarButton(
  action: RelatedListToolbarAction,
  translate: Translate,
  onTrigger: ToolbarActionButton["onTrigger"],
): ToolbarActionButton {
  return {
    ...actionFace(action, translate(action.label), actionIconOf(action)),
    ...(action.kind === "writeHandler" && {
      ...actionConfirm(action, translate, (text) => resolveRowText(text, translate, {})),
      ...(action.typeToConfirm !== undefined && { typeToConfirm: action.typeToConfirm.value }),
    }),
    // `true` locks the button here; a query gate only carries the reason, the gate hook locks it while it holds.
    ...(action.disabled === true && { disabled: true as const }),
    ...(action.disabled !== undefined &&
      action.disabledReason !== undefined && { disabledReason: translate(action.disabledReason) }),
    onTrigger,
  };
}
