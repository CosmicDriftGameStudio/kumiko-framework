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

  test("a disabled item keeps its reason out of the dimmed label", async () => {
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
    const item = screen.getByTestId("action-overflow-menu-item-a");
    expect(item.className).toContain("flex-col");
    expect(item.className).toContain("data-[disabled]:opacity-100");
    expect(item.hasAttribute("title")).toBe(false);
    expect(screen.getByText("Needs the larger plan").closest(".opacity-50")).toBeNull();
    expect(screen.getByText("Alpha").className).toContain("opacity-50");
    const plain = screen.getByTestId("action-overflow-menu-item-b");
    expect(plain.className).not.toContain("flex-col");
    expect(plain.hasAttribute("title")).toBe(false);
  });

  test("an enabled item with a stray reason stays a plain, undimmed entry", async () => {
    if (ActionOverflowMenu === undefined) throw new Error("ActionOverflowMenu primitive missing");
    render(
      <ActionOverflowMenu
        label="More"
        items={[
          { id: "a", label: "Alpha", disabledReason: "Needs the larger plan", onSelect: () => {} },
        ]}
      />,
    );
    await userEvent.click(screen.getByTestId("action-overflow-menu-trigger"));
    const item = screen.getByTestId("action-overflow-menu-item-a");
    expect(item.className).not.toContain("flex-col");
    expect(item.textContent).toBe("Alpha");
    expect(item.querySelector(".opacity-50")).toBeNull();
  });

  test("the trigger shares the icon Button sizing, including the phone touch target", () => {
    if (ActionOverflowMenu === undefined) throw new Error("ActionOverflowMenu primitive missing");
    render(<ActionOverflowMenu label="More" items={[]} />);
    const trigger = screen.getByTestId("action-overflow-menu-trigger");
    expect(trigger.dataset["slot"]).toBe("button");
    expect(trigger.className).toContain("max-md:size-11");
  });
});
