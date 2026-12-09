import { describe, expect, test } from "bun:test";
import { HeaderActionReasons } from "../../app/header-action-reasons.tsx";
import { headerButtonReasons } from "../../app/header-actions.ts";
import { HeaderActionsBar } from "../../app/header-actions-bar.tsx";
import { RenderEditActionButton } from "../../components/render-edit-action-button.tsx";
import type { RenderEditAction } from "../../components/render-edit-types.ts";
import { DefaultButton } from "../primitives/button.tsx";
import { render, screen, within } from "./test-utils.tsx";

const REASON = "Confirm the address first";

const lockedAction: RenderEditAction = {
  id: "pay",
  label: "Pay now",
  onPress: () => {},
  disabled: true,
  disabledReason: REASON,
};

const secondLocked: RenderEditAction = { ...lockedAction, id: "send", label: "Send" };

function bar(actions: readonly RenderEditAction[], reasonBelow = false) {
  return (
    <HeaderActionsBar
      actions={actions}
      Button={DefaultButton}
      Dialog={() => null}
      ActionOverflowMenu={() => null}
      onError={() => {}}
      reasonBelow={reasonBelow}
    />
  );
}

describe("header action disabled reason", () => {
  test("a locked header button keeps tooltip and screen-reader description and stacks no line by default", () => {
    render(bar([lockedAction]));
    expect(screen.queryByTestId("render-edit-action-pay-disabled-reason")).toBeNull();
    const button = screen.getByTestId("render-edit-action-pay");
    expect(button.closest("span[title]")?.getAttribute("title")).toBe(REASON);
    const describedBy = button.getAttribute("aria-describedby");
    expect(describedBy).not.toBeNull();
    const description = describedBy === null ? null : document.getElementById(describedBy);
    expect(description?.textContent).toBe(REASON);
    expect(description?.className).toContain("sr-only");
  });

  test("outside the shell header each locked button stacks its own reason line", () => {
    render(bar([lockedAction, secondLocked], true));
    expect(screen.getAllByTestId(/-disabled-reason$/)).toHaveLength(2);
  });

  test("two locked header actions with the same reason show it once, under the buttons and outside their container", () => {
    const actions = [lockedAction, secondLocked];
    render(
      <div>
        <div data-testid="buttons">{bar(actions)}</div>
        <HeaderActionReasons
          testId="reasons"
          reasons={headerButtonReasons({ actions, compact: false })}
        />
      </div>,
    );
    const lines = within(screen.getByTestId("reasons")).getAllByText(REASON);
    expect(lines).toHaveLength(1);
  });

  test("different reasons stand one under the other; a phone icon-only primary has none", () => {
    const other: RenderEditAction = { ...secondLocked, disabledReason: "Add a payment method" };
    expect(headerButtonReasons({ actions: [lockedAction, other], compact: false })).toEqual([
      REASON,
      "Add a payment method",
    ]);
    expect(
      headerButtonReasons({
        actions: [{ ...lockedAction, icon: "pencil" }],
        preferredPrimaryId: "pay",
        compact: true,
      }),
    ).toEqual([]);
  });

  test("an icon-only button has no room for the reason line, tooltip and description stay", () => {
    render(
      <RenderEditActionButton
        action={{ ...lockedAction, icon: "pencil" }}
        Button={DefaultButton}
        Dialog={() => null}
        iconOnly
        reasonBelow
        onError={() => {}}
      />,
    );
    expect(screen.queryByTestId("render-edit-action-pay-disabled-reason")).toBeNull();
    expect(
      screen.getByTestId("render-edit-action-pay").getAttribute("aria-describedby"),
    ).not.toBeNull();
  });

  test("a locked button outside the shell header shows its reason in the line under it", () => {
    render(bar([lockedAction], true));
    expect(screen.getByTestId("render-edit-action-pay-disabled-reason").textContent).toBe(REASON);
  });

  test("an enabled action has no description", () => {
    render(bar([{ id: "go", label: "Go", onPress: () => {} }]));
    expect(screen.getByTestId("render-edit-action-go").getAttribute("aria-describedby")).toBeNull();
  });
});
