// A text field with a maxLength shows "length / max" under the control while typing; over the limit
// the counter turns to the error variant and the too_big issue appears at once. The value is never cut.

import { describe, expect, test } from "bun:test";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import type { EditFieldViewModel } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  type FieldProps,
  PrimitivesProvider,
  type PrimitivesRegistry,
  type TextProps,
} from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { RenderField } from "../render-field.tsx";

const noop = (): ReactNode => null;
let capturedIssues: FieldProps["issues"];

const primitives: PrimitivesRegistry = createStubPrimitives({
  Button: noop,
  Banner: noop,
  Field: (props: FieldProps) => {
    capturedIssues = props.issues;
    return props.children;
  },
  Input: noop,
  DataTable: noop,
  Form: noop,
  Section: noop,
  Card: noop,
  Grid: noop,
  GridCell: noop,
  Text: ({ variant, children }: TextProps) => <span data-variant={variant}>{children}</span>,
  Heading: noop,
  Dialog: noop,
  Modal: noop,
  Lightbox: noop,
  ConfigSourceBadge: noop,
  ConfigCascadeView: noop,
  Link: noop,
});

function textField(length: number, maxLength: number | undefined): EditFieldViewModel {
  return {
    field: "title",
    label: "Title",
    type: "text",
    value: "x".repeat(length),
    visible: true,
    readOnly: false,
    required: false,
    ...(maxLength !== undefined && { maxLength }),
  };
}

function renderField(field: EditFieldViewModel) {
  capturedIssues = undefined;
  return render(
    <LocaleProvider resolver={createStaticLocaleResolver({ locale: "en-US" })}>
      <PrimitivesProvider value={primitives}>
        <RenderField field={field} onChange={() => {}} />
      </PrimitivesProvider>
    </LocaleProvider>,
  );
}

describe("RenderField length counter", () => {
  test("shows the typed length against the limit without an error", () => {
    const { container } = renderField(textField(143, 200));
    const counter = container.querySelector("span");
    expect(counter?.textContent).toBe("143 / 200");
    expect(counter?.getAttribute("data-variant")).toBe("small");
    expect(capturedIssues ?? []).toHaveLength(0);
  });

  test("over the limit the counter is an error and the too_big issue shows immediately", () => {
    const { container } = renderField(textField(205, 200));
    const counter = container.querySelector("span");
    expect(counter?.textContent).toBe("205 / 200");
    expect(counter?.getAttribute("data-variant")).toBe("error");
    expect(capturedIssues).toEqual([
      {
        path: "title",
        code: "too_big",
        i18nKey: "errors.validation.too_big",
        params: { maximum: 200 },
      },
    ]);
  });

  test("no counter for a document-editor field, whose value is HTML", () => {
    const field: EditFieldViewModel = {
      ...textField(5, 200),
      type: "longText",
      editor: "document",
    };
    expect(renderField(field).container.querySelector("span")).toBeNull();
  });

  test("no counter without a limit or when the field is read-only", () => {
    expect(renderField(textField(5, undefined)).container.querySelector("span")).toBeNull();
    const readOnly = { ...textField(5, 200), readOnly: true };
    expect(renderField(readOnly).container.querySelector("span")).toBeNull();
  });
});
