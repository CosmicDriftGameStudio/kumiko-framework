import { isValidElement, type ReactNode } from "react";
import type { ButtonProps } from "../primitives.tsx";
import { flattenChildren } from "./layout-helpers.tsx";
import type { SheetMainAction } from "./sheet-header-context.ts";

/** The details of a lone submit button with a text label; any other action set stays in the form's footer. */
export function sheetMainActionOf(
  actions: ReactNode,
  onSubmit: () => void,
): SheetMainAction | undefined {
  const nodes = flattenChildren(actions);
  const [only] = nodes;
  if (nodes.length !== 1 || !isValidElement<ButtonProps>(only)) return undefined;
  const { type, children, disabled, loading, onClick } = only.props;
  if (type !== "submit" || typeof children !== "string") return undefined;
  return {
    label: children,
    disabled: disabled === true,
    loading: loading === true,
    onPress: () => {
      void onClick?.();
      onSubmit();
    },
  };
}
