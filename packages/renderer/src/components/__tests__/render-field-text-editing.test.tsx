// Typing into text fields: length counter, document editor with its textarea fallback, URL keyboard.

import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { type ContentEditorProps, ContentEditorsProvider } from "../../app/content-editors.tsx";
import { type InputProps, PrimitivesProvider } from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { defaultPrimitives } from "../../web/primitives/index.tsx";
import { DocumentFieldEditor } from "../document-field-editor.tsx";
import { type FieldOverrides, showField, viewField } from "./_render-field-stage.tsx";

const ClearingEditor = ({ onChange }: ContentEditorProps) => (
  <button type="button" onClick={() => onChange("<p></p>")}>
    clear
  </button>
);

const Textarea = (props: InputProps) =>
  props.kind === "textarea" ? (
    <textarea value={props.value} onChange={(event) => props.onChange(event.target.value)} />
  ) : null;
const textareaPrimitives = createStubPrimitives({ Input: Textarea });

function Harness({ initial, seen }: { readonly initial: string; readonly seen: unknown[] }) {
  const [value, setValue] = useState(initial);
  const onChange = (next: unknown) => {
    seen.push(next);
    setValue(String(next));
  };
  return (
    <PrimitivesProvider value={textareaPrimitives}>
      <DocumentFieldEditor id="body" value={value} readOnly={false} onChange={onChange} />
    </PrimitivesProvider>
  );
}

// The value is never cut; over the limit the save-time issue already shows while typing.
describe("length counter", () => {
  const showText = (length: number, overrides: FieldOverrides = {}) => {
    const field = viewField({ value: "x".repeat(length), maxLength: 200, ...overrides });
    const { container, issues } = showField(field);
    const counter = container.querySelector("span");
    const text = counter?.textContent;
    return { text, variant: counter?.getAttribute("data-variant"), issues: issues() };
  };

  test("stays away below 80 percent of the limit", () => {
    expect(showText(0).text).toBeUndefined();
    expect(showText(159).text).toBeUndefined();
  });

  test("shows the typed length against the limit from 80 percent on", () => {
    expect(showText(160)).toEqual({ text: "160 / 200", variant: "small", issues: [] });
  });

  test("turns into an error over the limit", () => {
    const params = { maximum: 200 };
    const i18nKey = "errors.validation.too_big";
    const tooBig = { path: "title", code: "too_big", i18nKey, params };
    expect(showText(205)).toEqual({ text: "205 / 200", variant: "error", issues: [tooBig] });
  });

  test.each<[string, FieldOverrides]>([
    ["a document field, whose value is HTML", { type: "longText", editor: "document" }],
    ["a field without a limit", { maxLength: undefined }],
    ["a read-only field", { readOnly: true }],
  ])("is missing for %s", (_name, overrides) => {
    expect(showText(190, overrides).text).toBeUndefined();
  });
});

describe("document editor", () => {
  const body: FieldOverrides = {
    type: "longText",
    editor: "document",
    value: "<p>Hello <strong>Anna</strong></p>",
  };

  test("an emptied editor reports an empty string, not an empty paragraph", () => {
    const { changes } = showField(viewField(body), {
      frame: (view) => (
        <ContentEditorsProvider value={{ document: ClearingEditor }}>{view}</ContentEditorsProvider>
      ),
    });
    fireEvent.click(screen.getByRole("button", { name: "clear" }));
    expect(changes).toEqual([""]);
  });

  test("the read-only text shows no markup", () => {
    const { container } = showField(viewField({ ...body, readOnly: true }), {
      valueDisplay: "text",
    });
    expect(container.textContent).toBe("Hello Anna");
  });
});

describe("without a registered document editor a textarea edits the HTML value", () => {
  const textarea = () => screen.getByRole<HTMLTextAreaElement>("textbox");

  test("shows the HTML value as plain text", () => {
    render(<Harness initial={"<p>Dear &lt;you&gt;,</p><p>a<br>b</p>"} seen={[]} />);
    expect(textarea().value).toBe("Dear <you>,\n\na\nb");
  });

  test.each([
    ["typed text is reported as escaped paragraphs", "", "a < b ", "<p>a &lt; b</p>"],
    ["clearing the text reports an empty string", "<p>x</p>", "", ""],
  ])("%s, the typed text stays in the box", (_name, initial, typed, reported) => {
    const seen: unknown[] = [];
    render(<Harness initial={initial} seen={seen} />);
    fireEvent.change(textarea(), { target: { value: typed } });
    expect(seen).toEqual([reported]);
    expect(textarea().value).toBe(typed);
  });
});

test.each<[string, FieldOverrides, (string | null)[]]>([
  [
    "format url asks for the URL keyboard and leaves the text alone",
    { format: "url" },
    ["url", "none", "off"],
  ],
  ["a plain text field asks for nothing", {}, [null, null, null]],
])("the web input: %s", (_name, field, expected) => {
  showField(viewField(field), { primitives: defaultPrimitives });
  const input = screen.getByRole("textbox");
  const attributes = ["inputmode", "autocapitalize", "autocorrect"];
  expect(attributes.map((name) => input.getAttribute(name))).toEqual(expected);
});
