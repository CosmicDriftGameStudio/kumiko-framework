import { isValidElement, type ReactElement, type ReactNode } from "react";
import type { ButtonProps } from "../primitives.tsx";
import { SUBMIT_LABEL_PROP } from "../submit-label-prop.ts";
import { flattenChildren } from "./layout-helpers.tsx";
import type { SheetMainAction } from "./sheet-header-context.ts";

function isTextButton(node: ReactNode): node is ReactElement<ButtonProps> {
  return (
    isValidElement<ButtonProps>(node) &&
    typeof node.props.children === "string" &&
    (node.props.type !== undefined || node.props.onClick !== undefined)
  );
}

/**
 * The one text submit button goes to the bar; the other text buttons (e.g. "Discard") come back as `rest`.
 * Anything else, or no or several submit buttons, leaves all actions in the form's footer.
 */
export function splitSheetMainAction(
  actions: ReactNode,
  onSubmit: () => void,
): { readonly main: SheetMainAction; readonly rest: readonly ReactNode[] } | undefined {
  const nodes = flattenChildren(actions);
  if (!nodes.every(isTextButton)) return undefined;
  const submits = nodes.filter((node) => isTextButton(node) && node.props.type === "submit");
  const [only] = submits;
  if (submits.length !== 1 || !isTextButton(only)) return undefined;
  const { children, disabled, loading, onClick, variant } = only.props;
  return {
    main: {
      label: String(children),
      disabled: disabled === true,
      loading: loading === true,
      ...(variant === "danger" && { destructive: true }),
      ...(SUBMIT_LABEL_PROP in only.props && { ownLabel: true }),
      onPress: () => {
        void onClick?.();
        onSubmit();
      },
    },
    rest: nodes.filter((node) => node !== only),
  };
}
