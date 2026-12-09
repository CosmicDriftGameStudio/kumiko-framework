import type { ToolbarAction } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Translate } from "../headless/index.ts";

// `true` locks the button here; a query gate only carries the reason, the gate hook locks it while it holds.
export function toolbarDisabledProps(action: ToolbarAction, translate: Translate) {
  return {
    ...(action.disabled === true && { disabled: true as const }),
    ...(action.disabled !== undefined &&
      action.disabledReason !== undefined && { disabledReason: translate(action.disabledReason) }),
  };
}
