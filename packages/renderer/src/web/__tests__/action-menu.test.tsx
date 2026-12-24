import { describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { ActionMenu } from "../primitives/action-menu.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { click, render, screen } from "./test-utils.tsx";

const byId = (testId: string) => screen.getByTestId(testId);
const noop = () => {};

describe("ActionMenu", () => {
  test("the trigger has a label and a default testId", () => {
    const items = [{ kind: "item", id: "a", label: "Alpha", onSelect: noop }] as const;
    render(<ActionMenu trigger={<span>Open</span>} triggerLabel="More actions" items={items} />);
    expect(byId("action-menu-trigger").getAttribute("aria-label")).toBe("More actions");
    expect(byId("action-menu-trigger").textContent).toBe("Open");
  });

  test("the opened menu shows labels, icons, shortcuts, danger and disabled items", async () => {
    const onSelect = mock();
    render(
      <ActionMenu
        testId="am"
        trigger="Menu"
        align="start"
        minWidth="12rem"
        items={[
          { kind: "label", label: "Section" },
          { kind: "item", id: "edit", label: "Edit", icon: <i>✎</i>, shortcut: "⌘E", onSelect },
          { kind: "separator" },
          { kind: "item", id: "delete", label: "Delete", variant: "danger", onSelect: noop },
          { kind: "item", id: "off", label: "Off", disabled: true, onSelect: noop },
        ]}
      />,
    );
    await click(byId("am"));
    expect(screen.getByRole("menu").textContent).toBe("Section✎Edit⌘EDeleteOff");
    expect(screen.getAllByRole("separator")).toHaveLength(1);
    expect(byId("action-menu-item-delete").className).toContain("text-destructive");
    expect(byId("action-menu-item-off").getAttribute("data-disabled")).toBe("");
    await click(byId("action-menu-item-edit"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe("ActionOverflowMenu", () => {
  const { ActionOverflowMenu } = defaultPrimitives;
  if (ActionOverflowMenu === undefined) throw new Error("ActionOverflowMenu primitive missing");
  type Item = ComponentProps<typeof ActionOverflowMenu>["items"][number];
  const beta: Item = { id: "b", label: "Beta", onSelect: noop };
  const trigger = () => byId("action-overflow-menu-trigger");

  /** Opens the menu with Alpha and Beta. */
  async function openWith(alpha: Partial<Item>) {
    const items = [{ id: "a", label: "Alpha", onSelect: noop, ...alpha }, beta];
    render(<ActionOverflowMenu label="More" items={items} />);
    await click(trigger());
  }

  test("an item's own testId replaces the generated one", async () => {
    const onSelect = mock();
    await openWith({ testId: "custom-alpha", onSelect });
    expect(screen.queryByTestId("action-overflow-menu-item-a")).toBeNull();
    expect(byId("action-overflow-menu-item-b").textContent).toBe("Beta");
    await click(byId("custom-alpha"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  test("a disabled item shows its reason, undimmed, below the dimmed label", async () => {
    await openWith({ disabled: true, disabledReason: "Needs the larger plan" });
    const alpha = byId("action-overflow-menu-item-a");
    expect(alpha.textContent).toBe("AlphaNeeds the larger plan");
    expect(alpha.className).toContain("flex-col");
    expect(alpha.className).toContain("data-[disabled]:opacity-100");
    expect(alpha.hasAttribute("title")).toBe(false);
    expect(screen.getByText("Alpha").className).toContain("opacity-50");
    expect(screen.getByText("Needs the larger plan").closest(".opacity-50")).toBeNull();
  });

  test("an enabled item stays a plain entry, even with a stray reason", async () => {
    await openWith({ disabledReason: "Needs the larger plan" });
    const alpha = byId("action-overflow-menu-item-a");
    expect(alpha.textContent).toBe("Alpha");
    expect(alpha.className).not.toContain("flex-col");
    expect(alpha.querySelector(".opacity-50")).toBeNull();
    expect(byId("action-overflow-menu-item-b").className).not.toContain("flex-col");
    expect(byId("action-overflow-menu-item-b").hasAttribute("title")).toBe(false);
  });

  test("the trigger has the size of an icon button, including the phone touch target", () => {
    render(<ActionOverflowMenu label="More" items={[]} />);
    expect(trigger().dataset["slot"]).toBe("button");
    expect(trigger().className).toContain("max-md:size-11");
  });
});
