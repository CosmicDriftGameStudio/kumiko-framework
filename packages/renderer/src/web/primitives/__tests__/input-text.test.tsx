import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { FieldLayoutContext } from "../contexts.tsx";
import { defaultPrimitives } from "../index.tsx";

const { Input } = defaultPrimitives;
const field = { id: "field", name: "field", onChange: () => {} };
const testField = { ...field, testId: "tid" };

const fieldElement = () => document.getElementById(field.id);

function mountTextarea(
  props: { rows?: number; onKeyDown?: () => void; onSubmitShortcut?: () => void } = {},
): HTMLElement {
  render(<Input kind="textarea" value="" {...field} {...props} />);
  return screen.getByRole("textbox");
}

describe("attributes reach the native element", () => {
  test("text: testId, readOnly and data-*", () => {
    const dataAttributes = { "data-1p-ignore": "true" };
    render(<Input kind="text" value="" {...testField} readOnly dataAttributes={dataAttributes} />);
    const input = screen.getByTestId("tid");
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveProperty("readOnly", true);
    expect(input.getAttribute("data-1p-ignore")).toBe("true");
  });

  test("text: editable, without extra attributes or a button by default", () => {
    render(<Input kind="text" value="" {...testField} />);
    const input = screen.getByTestId("tid");
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveProperty("readOnly", false);
    expect(input.getAttribute("data-1p-ignore")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(() => fireEvent.keyDown(input, { key: "Enter" })).not.toThrow();
  });

  test("textarea: data-*", () => {
    const dataAttributes = { "data-testid": "notes-area" };
    render(<Input kind="textarea" value="" {...field} dataAttributes={dataAttributes} />);
    expect(screen.getByTestId("notes-area").tagName).toBe("TEXTAREA");
  });

  test.each(["email", "password", "number"] as const)("%s: testId", (kind) => {
    render(<Input kind={kind} value="" {...testField} />);
    expect(screen.getByTestId("tid").tagName).toBe("INPUT");
  });

  test.each([
    ["number", "INPUT"],
    ["password", "INPUT"],
    ["textarea", "TEXTAREA"],
  ] as const)("%s: a placeholder is set only when declared", (kind, tagName) => {
    const { rerender } = render(<Input kind={kind} value="" {...field} />);
    expect(fieldElement()?.hasAttribute("placeholder")).toBe(false);
    rerender(<Input kind={kind} value="" {...field} placeholder="Type here …" />);
    expect(screen.getByPlaceholderText("Type here …").tagName).toBe(tagName);
  });
});

describe("text endAction", () => {
  test("an icon action is an aria-labelled toggle button inside the input wrapper", () => {
    const toggle = { ariaLabel: "Dictate", onClick: () => {}, pressed: true };
    const endAction = { icon: <span>mic</span>, ...toggle };
    render(<Input kind="text" value="" {...testField} endAction={endAction} />);
    const button = screen.getByRole("button", { name: "Dictate" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.parentElement).toBe(screen.getByTestId("tid").parentElement);
    expect(screen.getByTestId("tid-end-action")).toBe(button);
  });

  test("a click fires onClick without submitting a surrounding form", () => {
    const onClick = mock(() => {});
    const onSubmit = mock(() => {});
    const endAction = { icon: <span>mic</span>, ariaLabel: "Dictate", onClick };
    render(
      <form onSubmit={onSubmit}>
        <Input kind="text" value="" {...testField} endAction={endAction} />
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test("a labelled action is a text button that keeps typed text clear of it", () => {
    const onClick = mock(() => {});
    const endAction = { label: "Antworten", onClick };
    render(<Input kind="text" value="" {...testField} endAction={endAction} />);
    const button = screen.getByRole("button", { name: "Antworten" });
    expect(button.textContent).toBe("Antworten");
    expect(screen.getByTestId("tid").className).toContain("pr-28");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("onKeyDown", () => {
  test("text: reports every key", () => {
    const keys: string[] = [];
    render(<Input kind="text" value="" {...testField} onKeyDown={(e) => keys.push(e.key)} />);
    fireEvent.keyDown(screen.getByTestId("tid"), { key: "Enter" });
    fireEvent.keyDown(screen.getByTestId("tid"), { key: "a" });
    expect(keys).toEqual(["Enter", "a"]);
  });

  test("textarea: carries shiftKey, so Enter and Shift+Enter can be told apart", () => {
    const events: Array<{ key: string; shiftKey: boolean }> = [];
    render(
      <Input
        kind="textarea"
        value=""
        {...field}
        onKeyDown={(e) => events.push({ key: e.key, shiftKey: e.shiftKey })}
      />,
    );
    const textarea = screen.getByRole("textbox");
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(events).toEqual([
      { key: "Enter", shiftKey: false },
      { key: "Enter", shiftKey: true },
    ]);
  });

  test("textarea: Ctrl+Enter fires onKeyDown and the submit shortcut", () => {
    const onKeyDown = mock(() => {});
    const onSubmitShortcut = mock(() => {});
    const textarea = mountTextarea({ onKeyDown, onSubmitShortcut });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onSubmitShortcut).toHaveBeenCalledTimes(1);
  });

  test("textarea: preventDefault in onKeyDown suppresses the submit shortcut", () => {
    const onSubmitShortcut = mock(() => {});
    render(
      <Input
        kind="textarea"
        value=""
        {...field}
        onKeyDown={(e) => e.preventDefault()}
        onSubmitShortcut={onSubmitShortcut}
      />,
    );
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", ctrlKey: true });
    expect(onSubmitShortcut).not.toHaveBeenCalled();
  });
});

describe("textarea onSubmitShortcut", () => {
  // fireEvent does not insert a newline itself; it returns false once the
  // default action (the newline) was prevented.
  test.each([
    ["Ctrl+Enter submits instead of adding a newline", { ctrlKey: true }, 1, false],
    ["Cmd+Enter submits instead of adding a newline", { metaKey: true }, 1, false],
    ["plain Enter only adds a newline", {}, 0, true],
  ])("%s", (_name, modifier, submits, addsNewline) => {
    const onSubmitShortcut = mock(() => {});
    const textarea = mountTextarea({ onSubmitShortcut });
    expect(fireEvent.keyDown(textarea, { key: "Enter", ...modifier })).toBe(addsNewline);
    expect(onSubmitShortcut).toHaveBeenCalledTimes(submits);
  });

  test("aria-keyshortcuts advertises both chords", () => {
    const withShortcut = mountTextarea({ onSubmitShortcut: () => {} });
    expect(withShortcut.getAttribute("aria-keyshortcuts")).toBe("Control+Enter Meta+Enter");
  });

  test("without a shortcut no aria-keyshortcuts is advertised", () => {
    expect(mountTextarea().getAttribute("aria-keyshortcuts")).toBeNull();
  });
});

// `field-sizing: content` on the vendored Textarea makes the `rows` attribute
// inert, so the row count has to reach the height as a min-height floor.
describe("textarea rows", () => {
  test("declared rows drive the min-height, not just the attribute", () => {
    const textarea = mountTextarea({ rows: 16 });
    expect(textarea.getAttribute("rows")).toBe("16");
    expect(textarea.style.minHeight).toMatch(/calc\(16 \* 1lh/);
  });

  test("without rows the field is four lines tall", () => {
    expect(mountTextarea().style.minHeight).toMatch(/calc\(4 \* 1lh/);
  });

  // textareaMinHeight hardcodes this frame; a shadcn re-sync must fail here.
  test("the vendored textarea keeps the frame the min-height assumes", () => {
    const classes = mountTextarea({ rows: 4 }).className.split(/\s+/);
    expect(classes).toContain("py-2");
    expect(classes).toContain("border-[1.5px]");
  });
});

function InlineLayout({ children }: { readonly children: ReactNode }): ReactNode {
  return <FieldLayoutContext.Provider value="inline">{children}</FieldLayoutContext.Provider>;
}

test.each([
  ["switch", <Input key="switch" kind="boolean" value={false} {...field} />],
  [
    "inline checkbox",
    <InlineLayout key="inline">
      <Input kind="boolean" value={false} {...field} />
    </InlineLayout>,
  ],
])("a %s keeps its hidden form input inside a positioned wrapper", (_name, toggle) => {
  const { container } = render(<form>{toggle}</form>);
  const hiddenInput = container.querySelector("input[aria-hidden='true']");
  expect(hiddenInput?.parentElement?.classList.contains("relative")).toBe(true);
});
