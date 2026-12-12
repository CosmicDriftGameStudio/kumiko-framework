// TextFieldDef.format "url" is a pure render hint: the web input asks for the
// URL keyboard and switches off capitalising and autocorrect.

import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import type { EditFieldViewModel } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";
import { RenderField } from "../render-field.tsx";

afterEach(cleanup);

function renderTextField(overrides: Partial<EditFieldViewModel>): HTMLElement {
  render(
    <LocaleProvider resolver={createStaticLocaleResolver({ locale: "en-US" })}>
      <PrimitivesProvider value={defaultPrimitives}>
        <RenderField
          field={{
            field: "website",
            label: "Website",
            type: "text",
            value: "",
            visible: true,
            readOnly: false,
            required: false,
            ...overrides,
          }}
          onChange={() => {}}
        />
      </PrimitivesProvider>
    </LocaleProvider>,
  );
  return screen.getByRole("textbox");
}

describe("RenderField with web primitives, format: 'url'", () => {
  test("the input asks for the URL keyboard and leaves the typed text alone", () => {
    const input = renderTextField({ format: "url" });
    expect(input.getAttribute("inputmode")).toBe("url");
    expect(input.getAttribute("autocapitalize")).toBe("none");
    expect(input.getAttribute("autocorrect")).toBe("off");
  });

  test("a plain text field sets none of them", () => {
    const input = renderTextField({});
    expect(input.getAttribute("inputmode")).toBeNull();
    expect(input.getAttribute("autocorrect")).toBeNull();
  });
});
