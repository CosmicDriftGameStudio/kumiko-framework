import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { defaultPrimitives } from "../primitives/index.tsx";
import { render, screen } from "./test-utils.tsx";

const { ActionOverflowMenu } = defaultPrimitives;

describe("ActionOverflowMenu item testId", () => {
  test("a custom testId replaces the generated one and the item is clickable", async () => {
    if (ActionOverflowMenu === undefined) throw new Error("ActionOverflowMenu primitive missing");
    const onSelect = mock(() => {});
    render(
      <ActionOverflowMenu
        label="More"
        items={[
          { id: "a", label: "Alpha", testId: "custom-alpha", onSelect },
          { id: "b", label: "Beta", onSelect: () => {} },
        ]}
      />,
    );
    await userEvent.click(screen.getByTestId("action-overflow-menu-trigger"));
    expect(screen.queryByTestId("action-overflow-menu-item-a")).toBeNull();
    screen.getByTestId("action-overflow-menu-item-b");
    await userEvent.click(screen.getByTestId("custom-alpha"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  test("a disabled item shows its reason under the label", async () => {
    if (ActionOverflowMenu === undefined) throw new Error("ActionOverflowMenu primitive missing");
    render(
      <ActionOverflowMenu
        label="More"
        items={[
          {
            id: "a",
            label: "Alpha",
            disabled: true,
            disabledReason: "Needs the larger plan",
            onSelect: () => {},
          },
          { id: "b", label: "Beta", onSelect: () => {} },
        ]}
      />,
    );
    await userEvent.click(screen.getByTestId("action-overflow-menu-trigger"));
    expect(screen.getByTestId("action-overflow-menu-item-a").textContent).toContain(
      "Needs the larger plan",
    );
    expect(screen.getByTestId("action-overflow-menu-item-b").textContent).toBe("Beta");
  });

  test("the trigger shares the icon Button sizing, including the phone touch target", () => {
    if (ActionOverflowMenu === undefined) throw new Error("ActionOverflowMenu primitive missing");
    render(<ActionOverflowMenu label="More" items={[]} />);
    const trigger = screen.getByTestId("action-overflow-menu-trigger");
    expect(trigger.dataset["slot"]).toBe("button");
    expect(trigger.className).toContain("max-md:size-11");
  });
});
