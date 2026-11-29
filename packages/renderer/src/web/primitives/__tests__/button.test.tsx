import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { defaultPrimitives } from "../index.tsx";

const { Button } = defaultPrimitives;

describe("DefaultButton className/ref", () => {
  test("merged className is applied to the DOM node", () => {
    render(
      <Button className="my-custom-class" testId="btn">
        Save
      </Button>,
    );
    expect(screen.getByTestId("btn").className).toContain("my-custom-class");
  });

  test("ref is attached to the <button> element", () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <Button ref={ref} testId="btn">
        Save
      </Button>,
    );
    expect(ref.current).toBe(screen.getByTestId("btn"));
  });

  test("dataAttributes forwards data-* attributes to the <button>", () => {
    render(
      <Button dataAttributes={{ "data-action": "save" }} testId="btn">
        Save
      </Button>,
    );
    expect(screen.getByTestId("btn").getAttribute("data-action")).toBe("save");
  });
});

describe("DefaultButton icon (fw-ui-defaults)", () => {
  test("icon prop renders the resolved icon left of the text", () => {
    render(
      <Button icon="trash" testId="btn">
        Delete
      </Button>,
    );
    const btn = screen.getByTestId("btn");
    expect(btn.querySelector("svg")).not.toBeNull();
    expect(btn.textContent).toBe("Delete");
  });

  test("size='icon' + a resolved icon still renders icon, children and aria-label", () => {
    render(
      <Button icon="trash" size="icon" ariaLabel="Delete" testId="btn">
        Delete
      </Button>,
    );
    const btn = screen.getByTestId("btn");
    expect(btn.textContent).toBe("Delete");
    expect(btn.querySelector("svg")).not.toBeNull();
    expect(btn.getAttribute("aria-label")).toBe("Delete");
  });

  test("size='icon' without children renders the icon, accessible name comes from ariaLabel", () => {
    render(<Button icon="trash" size="icon" ariaLabel="Delete" testId="btn" />);
    const btn = screen.getByTestId("btn");
    expect(btn.querySelector("svg")).not.toBeNull();
    expect(btn.textContent).toBe("");
    expect(screen.getByRole("button", { name: "Delete" })).toBe(btn);
  });

  test("a button without children needs an icon and an ariaLabel (accessible name)", () => {
    // @ts-expect-error — icon-only without ariaLabel has no accessible name
    const withoutLabel = <Button icon="trash" size="icon" testId="no-label" />;
    // @ts-expect-error — neither children nor icon renders an empty button
    const withoutContent = <Button ariaLabel="Delete" testId="no-content" />;
    expect(withoutLabel.props.testId).toBe("no-label");
    expect(withoutContent.props.testId).toBe("no-content");
  });

  test("unknown icon key: no crash, falls back to rendering children only", () => {
    render(
      // @ts-expect-error — exercising the runtime fallback for a schema-supplied key outside the closed IconKey union
      <Button icon="not-a-real-icon" testId="btn">
        Delete
      </Button>,
    );
    const btn = screen.getByTestId("btn");
    expect(btn.querySelector("svg")).toBeNull();
    expect(btn.textContent).toBe("Delete");
  });
});

describe("DefaultButton secondary variant", () => {
  test("renders surface plus the input-token border, not a grey fill", () => {
    render(
      <Button variant="secondary" testId="btn">
        Cancel
      </Button>,
    );
    const { className } = screen.getByTestId("btn");
    expect(className).toContain("border-input");
    expect(className).toContain("bg-card");
    expect(className).not.toContain("bg-secondary");
  });

  test("ghost variant is primary-coloured text without a border", () => {
    render(
      <Button variant="ghost" testId="btn">
        Save and close
      </Button>,
    );
    expect(screen.getByTestId("btn").className).toContain("text-primary");
  });
});

describe("DefaultButton title and pressed", () => {
  test("title becomes the native tooltip attribute and pressed becomes aria-pressed", () => {
    render(
      <Button title="Mute" pressed testId="btn">
        Mute
      </Button>,
    );
    const button = screen.getByTestId("btn");
    expect(button.getAttribute("title")).toBe("Mute");
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });

  test("pressed={false} still renders aria-pressed=false", () => {
    render(
      <Button pressed={false} testId="btn">
        Mute
      </Button>,
    );
    expect(screen.getByTestId("btn").getAttribute("aria-pressed")).toBe("false");
  });

  test("both attributes are absent when the props are not set", () => {
    render(<Button testId="btn">Mute</Button>);
    const button = screen.getByTestId("btn");
    expect(button.hasAttribute("title")).toBe(false);
    expect(button.hasAttribute("aria-pressed")).toBe(false);
  });
});

describe("DefaultButton disabled tooltip wrapper", () => {
  test("width full: the tooltip wrapper stretches with the button", () => {
    render(
      <Button disabled disabledReason="Why not" width="full" testId="btn">
        Save
      </Button>,
    );
    const wrapper = screen.getByTestId("btn").closest("span[title]");
    expect(wrapper?.className).toContain("w-full");
  });

  test("a plain title on a disabled button adds no wrapper, so layout classes keep acting on the button", () => {
    render(
      <Button disabled title="Mute" className="ml-auto" testId="btn">
        Save
      </Button>,
    );
    const button = screen.getByTestId("btn");
    expect(button.closest("span[title]")).toBeNull();
    expect(button.getAttribute("title")).toBe("Mute");
  });

  test("default width: the wrapper stays inline-flex", () => {
    render(
      <Button disabled disabledReason="Why not" testId="btn">
        Save
      </Button>,
    );
    const wrapper = screen.getByTestId("btn").closest("span[title]");
    expect(wrapper?.className).toContain("inline-flex");
    expect(wrapper?.className).not.toContain("w-full");
  });
});

describe("DefaultButton plain variant", () => {
  test("has no fixed height or nowrap, keeps left alignment and the focus ring, and clicks", () => {
    let clicks = 0;
    render(
      <Button
        variant="plain"
        testId="btn"
        onClick={() => {
          clicks += 1;
        }}
      >
        Row
      </Button>,
    );
    const button = screen.getByTestId("btn");
    expect(button.className).not.toContain("h-9");
    expect(button.className).not.toContain("whitespace-nowrap");
    expect(button.className).toContain("text-left");
    expect(button.className).toContain("focus-visible:ring-[3px]");
    fireEvent.click(button);
    expect(clicks).toBe(1);
  });

  test("width full stretches the button", () => {
    render(
      <Button variant="plain" width="full" testId="btn">
        Row
      </Button>,
    );
    expect(screen.getByTestId("btn").className).toContain("w-full");
  });

  test("disabled sets the attribute and swallows the click", () => {
    let clicks = 0;
    render(
      <Button
        variant="plain"
        disabled
        testId="btn"
        onClick={() => {
          clicks += 1;
        }}
      >
        Row
      </Button>,
    );
    const button = screen.getByTestId("btn");
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(clicks).toBe(0);
  });
});

describe("DefaultButton pressed", () => {
  test("a pressed button is aria-pressed and carries the primary tint the idle one lacks", () => {
    const { rerender } = render(
      <Button pressed={false} testId="btn">
        Chip
      </Button>,
    );
    const idle = screen.getByTestId("btn");
    expect(idle.getAttribute("aria-pressed")).toBe("false");
    expect(idle.className).not.toContain("bg-primary/10");

    rerender(
      <Button pressed testId="btn">
        Chip
      </Button>,
    );
    const active = screen.getByTestId("btn");
    expect(active.getAttribute("aria-pressed")).toBe("true");
    expect(active.className).toContain("bg-primary/10");
    expect(active.className).toContain("border-primary");
  });
});
