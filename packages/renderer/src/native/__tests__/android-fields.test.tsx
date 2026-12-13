import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeField } = await import("../field.tsx");
const { NativeInput } = await import("../input.tsx");
const { COLORS } = await import("../palette.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { NativeHeading } = await import("../text.tsx");
const { Group } = await import("../home-parts.tsx");

afterEach(cleanup);

const originalOs = Platform.OS;
function setPlatform(os: "android" | "ios"): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}

const noop = (): void => {};

function rgbOf(css: string): string {
  const parts = css.match(/\d+(\.\d+)?/g) ?? [];
  return parts.slice(0, 3).join(",");
}

function hexRgb(hex: string): string {
  const digits = hex.replace("#", "");
  return [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16)).join(",");
}

const outlineOf = (id: string): HTMLElement => screen.getByTestId(`${id}-label-outline`);
const labelOf = (id: string): HTMLElement => screen.getByTestId(`${id}-label-outlined`);
const outlineColor = (id: string): string => rgbOf(getComputedStyle(outlineOf(id)).borderColor);
const labelSize = (id: string): string => getComputedStyle(labelOf(id)).fontSize;

describe("Android outlined fields", () => {
  beforeEach(() => setPlatform("android"));
  afterEach(() => setPlatform(originalOs as "android" | "ios"));

  test("an empty text field keeps its label inside; a filled one carries it on the top edge", () => {
    render(
      <NativeField id="empty" label="Titel">
        <NativeInput kind="text" id="empty" name="empty" value="" onChange={noop} />
      </NativeField>,
    );
    render(
      <NativeField id="filled" label="Notiz">
        <NativeInput kind="text" id="filled" name="filled" value="x" onChange={noop} />
      </NativeField>,
    );
    expect(labelSize("empty")).toBe("16px");
    expect(labelSize("filled")).toBe("12px");
  });

  test("the label moves up on focus", async () => {
    render(
      <NativeField id="title" label="Titel">
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    expect(labelSize("title")).toBe("16px");
    await userEvent.click(screen.getByRole("textbox", { name: "Titel" }));
    await waitFor(() => expect(labelSize("title")).toBe("12px"));
    expect(outlineColor("title")).toBe(hexRgb(COLORS.primary));
  });

  test("a required field marks its label with a star and shows no required placeholder", () => {
    render(
      <NativeField id="title" label="Titel" required>
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    expect(labelOf("title").textContent).toContain("Titel *");
    expect(screen.getByRole("textbox", { name: "Titel" }).getAttribute("placeholder")).toBeNull();
  });

  test("an error draws the outline in the error colour and the text below", () => {
    render(
      <NativeField
        id="title"
        label="Titel"
        issues={[{ path: "title", code: "required", i18nKey: "kumiko.validation.required" }]}
      >
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    expect(outlineColor("title")).toBe(hexRgb(COLORS.destructive));
    screen.getByRole("alert");
  });

  test("a resting outline uses the outline colour", () => {
    render(
      <NativeField id="title" label="Titel">
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    expect(outlineColor("title")).toBe(hexRgb(COLORS.mutedForeground));
  });

  test("a field with an icon rests its label at the same place as one without and floats it like any other", async () => {
    render(
      <NativeField id="plain" label="Hausnummer">
        <NativeInput kind="text" id="plain" name="plain" value="" onChange={noop} />
      </NativeField>,
    );
    render(
      <NativeField id="named" label="Name">
        <NativeInput kind="text" id="named" name="named" icon="building" value="" onChange={noop} />
      </NativeField>,
    );
    expect(labelOf("named").textContent).toBe("Name");
    expect(labelSize("named")).toBe("16px");
    expect(labelSize("plain")).toBe("16px");
    const leftOf = (id: string): number => Number.parseFloat(getComputedStyle(labelOf(id)).left);
    expect(leftOf("named")).toBe(leftOf("plain"));
    await userEvent.click(screen.getByRole("textbox", { name: "Name" }));
    await waitFor(() => expect(labelSize("named")).toBe("12px"));
    expect(labelOf("named").textContent).toBe("Name");
  });

  test("a date is the same outlined field, filled, with its label up", () => {
    render(
      <NativeField id="due" label="Fällig">
        <NativeInput kind="date" id="due" name="due" value="2026-12-24" onChange={noop} />
      </NativeField>,
    );
    expect(labelSize("due")).toBe("12px");
  });

  test("a select is an outlined field that shows the chosen option", () => {
    render(
      <NativeField id="size" label="Größe">
        <NativeInput
          kind="select"
          id="size"
          name="size"
          options={[{ value: "s", label: "Klein" }]}
          value="s"
          onChange={noop}
        />
      </NativeField>,
    );
    expect(labelSize("size")).toBe("12px");
    expect(screen.getByRole("combobox", { name: "Größe" }).textContent).toContain("Klein");
  });
});

function SymbolProbe({ name }: { readonly name: string }) {
  return <span data-testid={`symbol-${name}`} />;
}
const probeControls = { Symbol: SymbolProbe };

function renderSelect(disabled: boolean): void {
  render(
    <SystemControlsContext.Provider value={probeControls}>
      <NativeField id="size" label="Größe">
        <NativeInput
          kind="select"
          id="size"
          name="size"
          options={[{ value: "s", label: "Klein" }]}
          value="s"
          disabled={disabled}
          onChange={noop}
        />
      </NativeField>
    </SystemControlsContext.Provider>,
  );
}

describe("Android select field arrow", () => {
  beforeEach(() => setPlatform("android"));
  afterEach(() => setPlatform(originalOs as "android" | "ios"));

  test("an open field shows the arrow, a blocked one does not", () => {
    renderSelect(false);
    screen.getByTestId("symbol-chevron-down");
    cleanup();
    renderSelect(true);
    expect(screen.queryByTestId("symbol-chevron-down")).toBeNull();
  });
});

describe("Android section headings", () => {
  beforeEach(() => setPlatform("android"));
  afterEach(() => setPlatform(originalOs as "android" | "ios"));

  test("a section heading is sentence case in the primary colour without tracking", () => {
    render(<NativeHeading variant="section">Konto Einstellungen</NativeHeading>);
    const style = getComputedStyle(screen.getByText("Konto Einstellungen"));
    expect(style.textTransform).toBe("none");
    expect(style.fontSize).toBe("14px");
    expect(rgbOf(style.color)).toBe(hexRgb(COLORS.primary));
  });

  test("a home group title keeps its case", () => {
    render(<Group title="Konto">{null}</Group>);
    screen.getByText("Konto");
  });
});

describe("section headings off Android", () => {
  beforeEach(() => setPlatform("ios"));
  afterEach(() => setPlatform(originalOs as "android" | "ios"));

  test("a section heading keeps its case, grey and as large as the rows", () => {
    render(<NativeHeading variant="section">Konto Einstellungen</NativeHeading>);
    const style = getComputedStyle(screen.getByText("Konto Einstellungen"));
    expect(style.textTransform).not.toBe("uppercase");
    expect(style.fontSize).toBe("17px");
    expect(rgbOf(style.color)).toBe(hexRgb(COLORS.mutedForeground));
  });

  test("a home group title is written as declared", () => {
    render(<Group title="Konto">{null}</Group>);
    screen.getByText("Konto");
  });
});

describe("iOS fields stay grouped rows", () => {
  beforeEach(() => setPlatform("ios"));
  afterEach(() => setPlatform(originalOs as "android" | "ios"));

  test("a text line draws no outlined field and keeps the required placeholder", () => {
    render(
      <NativeField id="title" label="Titel" required>
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    expect(screen.queryByTestId("title-label-outline")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Titel" }).getAttribute("placeholder")).toBe(
      "Required",
    );
  });
});
