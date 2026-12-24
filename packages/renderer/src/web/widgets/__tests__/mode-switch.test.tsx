// ModeSwitch: selection, disabled options, counters, variants and frames.
import { describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { classesOf } from "../../__tests__/_primitives-helpers.tsx";
import { fireEvent, render, screen } from "../../__tests__/test-utils.tsx";
import { ModeSwitch } from "../mode-switch.tsx";

const modeSwitch = (props: Partial<ComponentProps<typeof ModeSwitch<string>>> = {}) => (
  <ModeSwitch<string>
    value="a"
    options={[
      { value: "a", label: "Modus A" },
      { value: "b", label: "Modus B" },
    ]}
    onChange={() => {}}
    testId="switch"
    {...props}
  />
);
const mode = (name: string) => screen.getByRole("button", { name });

describe("ModeSwitch", () => {
  test("marks the active option and fires onChange", () => {
    const onChange = mock((_value: string) => {});
    render(modeSwitch({ onChange }));
    expect(mode("Modus A").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(mode("Modus B"));
    expect(onChange).toHaveBeenCalledWith("b");
  });

  test("a disabled option is aria-disabled and does not fire onChange", () => {
    const onChange = mock((_value: string) => {});
    const options = [
      { value: "a", label: "A" },
      { value: "b", label: "B", disabled: true, tone: "warning" as const },
    ];
    render(modeSwitch({ onChange, options }));
    const disabled = screen.getByText("B");
    expect(disabled.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(disabled);
    expect(onChange).not.toHaveBeenCalled();
  });

  test("buttons are marked as a group", () => {
    render(modeSwitch());
    screen.getByRole("group");
  });

  test("grows with wrapped labels instead of clipping at a fixed height", () => {
    render(modeSwitch({ options: [{ value: "a", label: "A very long label that wraps" }] }));
    expect(classesOf("switch")).toContain("min-h-8");
    expect(classesOf("switch")).not.toContain("h-8");
  });

  test("pill variant uses a grey track and a raised active segment, plus className", () => {
    render(modeSwitch({ variant: "pill", className: "w-40" }));
    expect(classesOf("switch")).toContain("bg-muted");
    expect(classesOf("switch")).toContain("w-40");
    expect(mode("Modus A").className).toContain("bg-card");
    expect(mode("Modus B").className).not.toContain("bg-card");
  });

  test("default variant is a bordered control on the input surface", () => {
    render(modeSwitch());
    expect(classesOf("switch")).toContain("border-input");
    expect(classesOf("switch")).toContain("bg-transparent");
    expect(classesOf("switch")).not.toContain("bg-background");
    expect(mode("Modus A").className).toContain("bg-primary/10");
  });

  test("tone warning frames the whole switch, not the segment", () => {
    const options = [
      { value: "a", label: "A" },
      { value: "b", label: "B", tone: "warning" as const },
    ];
    render(modeSwitch({ options }));
    expect(classesOf("switch")).toContain("ring-status-warn");
    expect(classesOf(screen.getByText("B"))).not.toContain("ring-status-warn");
  });

  test("segmentWidth wide sets a minimum segment width; default does not", () => {
    const { rerender } = render(modeSwitch());
    expect(classesOf(screen.getByText("Modus A"))).not.toContain("min-w-20");
    rerender(modeSwitch({ segmentWidth: "wide" }));
    expect(classesOf(screen.getByText("Modus A"))).toContain("min-w-20");
  });

  test("only options with a count get a counter, muted while the option is inactive", () => {
    const options = [
      { value: "a", label: "Alle", count: 6 },
      { value: "todo", label: "Todo", count: 0 },
      { value: "read", label: "Gelesen" },
    ];
    render(modeSwitch({ options }));
    const activeCount = screen.getByTestId("switch-count-a");
    const inactiveCount = screen.getByTestId("switch-count-todo");
    expect(activeCount.textContent).toBe("6");
    expect(inactiveCount.textContent).toBe("0");
    expect(screen.queryByTestId("switch-count-read")).toBeNull();
    mode("Todo 0");
    expect(activeCount.className).not.toContain("text-muted-foreground");
    expect(inactiveCount.className).toContain("text-muted-foreground");
  });
});
