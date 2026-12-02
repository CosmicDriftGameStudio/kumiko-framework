import { describe, expect, test } from "bun:test";
import { HeaderActionsBar } from "../../app/header-actions-bar.tsx";
import type { RenderEditAction } from "../../components/render-edit-types.ts";
import { DefaultButton } from "../primitives/button.tsx";
import { render, screen } from "./test-utils.tsx";

const REASON = "Confirm the address first";

const lockedAction: RenderEditAction = {
  id: "pay",
  label: "Pay now",
  onPress: () => {},
  disabled: true,
  disabledReason: REASON,
};

function renderBar(actions: readonly RenderEditAction[]): void {
  render(
    <HeaderActionsBar
      actions={actions}
      Button={DefaultButton}
      Dialog={() => null}
      ActionOverflowMenu={() => null}
      onError={() => {}}
    />,
  );
}

describe("header action disabled reason", () => {
  test("a disabled header action keeps its reason as tooltip and screen-reader description, not as a visible line", () => {
    renderBar([lockedAction]);
    expect(screen.queryByTestId("render-edit-action-pay-disabled-reason")).toBeNull();
    const button = screen.getByTestId("render-edit-action-pay");
    expect(button.closest("span[title]")?.getAttribute("title")).toBe(REASON);
    const describedBy = button.getAttribute("aria-describedby");
    expect(describedBy).not.toBeNull();
    const description = describedBy === null ? null : document.getElementById(describedBy);
    expect(description?.textContent).toBe(REASON);
    expect(description?.className).toContain("sr-only");
  });

  test("two disabled actions with the same reason do not print it twice as visible text", () => {
    renderBar([lockedAction, { ...lockedAction, id: "send", label: "Send" }]);
    expect(screen.queryAllByTestId(/-disabled-reason$/)).toHaveLength(0);
  });

  test("an enabled action has no description", () => {
    renderBar([{ id: "go", label: "Go", onPress: () => {} }]);
    expect(screen.getByTestId("render-edit-action-go").getAttribute("aria-describedby")).toBeNull();
  });
});
