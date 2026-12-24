import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, createRef } from "react";
import { defaultPrimitives } from "../index.tsx";

const { Button } = defaultPrimitives;

function mountButton(props: ComponentProps<typeof Button>): HTMLElement {
  render(<Button testId="btn" {...props} />);
  return screen.getByTestId("btn");
}

test("className, ref and data-* attributes reach the <button>", () => {
  const ref = createRef<HTMLButtonElement>();
  const button = mountButton({
    children: "Save",
    className: "my-custom-class",
    ref,
    dataAttributes: { "data-action": "save" },
  });
  expect(button.className).toContain("my-custom-class");
  expect(ref.current === button).toBe(true);
  expect(button.getAttribute("data-action")).toBe("save");
});

describe("icon", () => {
  test("is rendered next to the text", () => {
    const button = mountButton({ children: "Delete", icon: "trash" });
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button.textContent).toBe("Delete");
  });

  test("size icon keeps icon, children and aria-label", () => {
    const button = mountButton({
      children: "Delete",
      icon: "trash",
      size: "icon",
      ariaLabel: "Delete",
    });
    expect(button.textContent).toBe("Delete");
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button.getAttribute("aria-label")).toBe("Delete");
  });

  test("size icon without children takes its accessible name from ariaLabel", () => {
    const button = mountButton({ icon: "trash", size: "icon", ariaLabel: "Delete" });
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button.textContent).toBe("");
    expect(screen.getByRole("button", { name: "Delete" })).toBe(button);
  });

  test("a button without children needs an icon and an ariaLabel (accessible name)", () => {
    // @ts-expect-error — icon-only without ariaLabel has no accessible name
    const withoutLabel = <Button icon="trash" size="icon" testId="no-label" />;
    // @ts-expect-error — neither children nor icon renders an empty button
    const withoutContent = <Button ariaLabel="Delete" testId="no-content" />;
    expect(withoutLabel.props.testId).toBe("no-label");
    expect(withoutContent.props.testId).toBe("no-content");
  });

  test("an unknown icon key does not crash and renders the children only", () => {
    render(
      // @ts-expect-error — a schema can supply a key outside the closed IconKey union
      <Button icon="not-a-real-icon" testId="btn">
        Delete
      </Button>,
    );
    const button = screen.getByTestId("btn");
    expect(button.querySelector("svg")).toBeNull();
    expect(button.textContent).toBe("Delete");
  });
});

describe("variants", () => {
  test("secondary is a surface with the input border, not a grey fill", () => {
    const { className } = mountButton({ children: "Cancel", variant: "secondary" });
    expect(className).toContain("border-input");
    expect(className).toContain("bg-card");
    expect(className).not.toContain("bg-secondary");
  });

  test("ghost is primary-coloured text", () => {
    const { className } = mountButton({ children: "Save and close", variant: "ghost" });
    expect(className).toContain("text-primary");
  });

  test("plain has no fixed height or nowrap, is left-aligned with a focus ring, and clicks", () => {
    const onClick = mock(() => {});
    const button = mountButton({ children: "Row", variant: "plain", onClick });
    expect(button.className).not.toContain("h-9");
    expect(button.className).not.toContain("whitespace-nowrap");
    expect(button.className).toContain("text-left");
    expect(button.className).toContain("focus-visible:ring-[3px]");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test("plain stretches with width full", () => {
    const { className } = mountButton({ children: "Row", variant: "plain", width: "full" });
    expect(className).toContain("w-full");
  });

  test("plain disabled sets the attribute and swallows the click", () => {
    const onClick = mock(() => {});
    const button = mountButton({ children: "Row", variant: "plain", disabled: true, onClick });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("title and pressed", () => {
  test("pressed sets title, aria-pressed and the primary tint", () => {
    const button = mountButton({ children: "Mute", title: "Mute", pressed: true });
    expect(button.getAttribute("title")).toBe("Mute");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.className).toContain("bg-primary/10");
    expect(button.className).toContain("border-primary");
  });

  test("pressed={false} is announced but not tinted", () => {
    const button = mountButton({ children: "Mute", pressed: false });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.className).not.toContain("bg-primary/10");
  });

  test("both attributes are absent when the props are not set", () => {
    const button = mountButton({ children: "Mute" });
    expect(button.hasAttribute("title")).toBe(false);
    expect(button.hasAttribute("aria-pressed")).toBe(false);
  });
});

describe("disabled button tooltip", () => {
  const tooltipWrapper = (button: HTMLElement) => button.closest("span[title]");

  test("the wrapper around a disabled reason stays inline-flex", () => {
    const button = mountButton({ children: "Save", disabled: true, disabledReason: "Why not" });
    expect(tooltipWrapper(button)?.className).toContain("inline-flex");
    expect(tooltipWrapper(button)?.className).not.toContain("w-full");
  });

  test("the wrapper stretches with width full", () => {
    const reason = { disabled: true, disabledReason: "Why not" };
    const button = mountButton({ children: "Save", width: "full", ...reason });
    expect(tooltipWrapper(button)?.className).toContain("w-full");
  });

  test("a plain title adds no wrapper, so layout classes keep acting on the button", () => {
    const layout = { title: "Mute", className: "ml-auto" };
    const button = mountButton({ children: "Save", disabled: true, ...layout });
    expect(tooltipWrapper(button)).toBeNull();
    expect(button.getAttribute("title")).toBe("Mute");
  });
});
