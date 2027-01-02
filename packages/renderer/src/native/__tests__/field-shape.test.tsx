import { afterEach, describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { createMockDispatcher } from "../../testing.ts";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeField } = await import("../field.tsx");
const { NativeInput } = await import("../input.tsx");
const { NativeText } = await import("../text.tsx");
const { fieldOf, showField } = await import("../../components/__tests__/_render-field-stage.tsx");

afterEach(cleanup);

const { SystemControlsContext } = await import("../system-controls.ts");

const noop = (): void => {};

function StubSymbol({ name }: { readonly name: string }): ReactElement {
  return <span data-testid="field-symbol">{name}</span>;
}

describe("NativeField as a grouped row", () => {
  test("a required empty line shows the required placeholder and no star", () => {
    render(
      <NativeField id="title" label="Titel" required>
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    expect(screen.getByRole("textbox", { name: "Titel" }).getAttribute("placeholder")).toBe(
      "Required",
    );
    expect(screen.queryByText("*")).toBeNull();
  });

  test("a required empty multi-line input shows the required placeholder and no star", () => {
    render(
      <NativeField id="body" label="Beschreibung" required>
        <NativeInput kind="textarea" id="body" name="body" value="" onChange={noop} />
      </NativeField>,
    );
    expect(screen.getByRole("textbox", { name: "Beschreibung" }).getAttribute("placeholder")).toBe(
      "Required",
    );
    expect(screen.queryByText("*")).toBeNull();
  });

  test("a text beside the control keeps the inset of the row", () => {
    render(
      <NativeField id="title" label="Titel">
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
        <NativeText variant="small">0 / 100</NativeText>
      </NativeField>,
    );
    const box = screen.getByText("0 / 100").parentElement;
    expect(box === null ? "" : getComputedStyle(box).paddingLeft).toBe("16px");
  });

  test("a changed line stays a row under its plain name", () => {
    render(
      <NativeField id="title" label="Titel" testId="f-title" changed>
        <NativeInput kind="text" id="title" name="title" value="x" onChange={noop} />
      </NativeField>,
    );
    screen.getByRole("textbox", { name: "Titel" });
    expect(screen.queryByTestId("f-title-changed")).toBeNull();
    expect(screen.getAllByText("Titel")).toHaveLength(1);
  });

  test("a tap on the name puts the cursor into the line", async () => {
    render(
      <NativeField id="title" label="Titel">
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    await userEvent.click(screen.getByText("Titel"));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Titel" }));
  });

  test("an optional empty line shows no placeholder", () => {
    render(
      <NativeField id="note" label="Notiz">
        <NativeInput kind="text" id="note" name="note" value="" onChange={noop} />
      </NativeField>,
    );
    expect(screen.getByRole("textbox", { name: "Notiz" }).getAttribute("placeholder")).toBeNull();
  });

  test("a multi-line input keeps its small name above the text, also once it holds a value", () => {
    render(
      <NativeField id="body" label="Beschreibung">
        <NativeInput kind="textarea" id="body" name="body" value="Langer Text" onChange={noop} />
      </NativeField>,
    );
    expect(screen.getAllByText("Beschreibung")).toHaveLength(1);
    expect(screen.getByRole("textbox", { name: "Beschreibung" }).textContent).toContain(
      "Langer Text",
    );
  });

  test("the description and the error stand under the group", () => {
    render(
      <NativeField
        id="title"
        label="Titel"
        description="Wird öffentlich gezeigt."
        issues={[{ path: "title", code: "required", i18nKey: "kumiko.validation.required" }]}
      >
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    screen.getByText("Wird öffentlich gezeigt.");
    screen.getByRole("alert");
  });

  test("a locked choice with a value reads as one line, name and value, without chevron", () => {
    render(
      <NativeField id="incident" label="Vorfall">
        <NativeInput
          kind="select"
          id="incident"
          name="incident"
          options={[{ value: "1", label: "Sluggish API" }]}
          value="1"
          onChange={noop}
          disabled
        />
      </NativeField>,
    );
    const row = screen.getByRole("combobox", { name: "Vorfall" });
    expect(row.textContent).toBe("Vorfall: Sluggish API");
  });

  test("a multi-select reference beside its create dialog is a row, and its name opens the picker", async () => {
    render(
      <NativeField id="components" label="Betroffene Komponenten">
        <>
          <NativeInput
            kind="combobox"
            id="components"
            name="components"
            multiple
            options={[{ value: "1", label: "Router" }]}
            value={[]}
            onChange={noop}
          />
          <></>
        </>
      </NativeField>,
    );
    const row = screen.getByRole("combobox", { name: "Betroffene Komponenten" });
    expect(row.textContent).toContain("None");
    await userEvent.setup().click(screen.getByText("Betroffene Komponenten"));
    await screen.findByText("Router");
  });
});

describe("NativeField with a field symbol", () => {
  test("a row draws no symbol, so all names of a card line up, and a tap on the name focuses the line", async () => {
    render(
      <SystemControlsContext.Provider value={{ Symbol: StubSymbol }}>
        <NativeField id="name" label="Name">
          <NativeInput kind="text" id="name" name="name" icon="building" value="" onChange={noop} />
        </NativeField>
      </SystemControlsContext.Provider>,
    );
    const label = screen.getByText("Name");
    expect(screen.queryByTestId("field-symbol")).toBeNull();
    await userEvent.click(label);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Name" }));
  });

  test("the name has no percentage width limit of its own, only the box around it has", () => {
    render(
      <SystemControlsContext.Provider value={{ Symbol: StubSymbol }}>
        <NativeField id="name" label="Name">
          <NativeInput kind="text" id="name" name="name" icon="building" value="" onChange={noop} />
        </NativeField>
      </SystemControlsContext.Provider>,
    );
    const label = screen.getByText("Name");
    expect(getComputedStyle(label).maxWidth).not.toMatch(/%/);
    const box = label.parentElement;
    expect(box).not.toBeNull();
    expect(getComputedStyle(box as HTMLElement).maxWidth).toMatch(/%/);
  });

  test("the name beside a switch takes the rest of the row", () => {
    render(
      <NativeField id="hide" label="Hide the note in the footer">
        <NativeInput kind="boolean" id="hide" name="hide" value={false} onChange={noop} />
      </NativeField>,
    );
    const box = screen.getByText("Hide the note in the footer").parentElement as HTMLElement;
    expect(getComputedStyle(box).maxWidth).toBe("100%");
    expect(getComputedStyle(box).flexGrow).toBe("1");
  });
});

describe("NativeField notes, errors and groups", () => {
  test("a line with a note below its control stays a row and the note stands under the card", () => {
    render(
      <NativeField
        id="footer"
        label="Link 1"
        appendixPlacement="below-control"
        fieldAppendix={<span data-testid="origin">Uses the default</span>}
      >
        <NativeInput kind="text" id="footer" name="footer" value="" onChange={noop} />
      </NativeField>,
    );
    screen.getByRole("textbox", { name: "Link 1" });
    expect(screen.getAllByText("Link 1")).toHaveLength(1);
    screen.getByTestId("origin");
  });

  test("a generic message next to a specific one is not shown twice", () => {
    render(
      <NativeField
        id="url"
        label="URL"
        issues={[
          {
            path: "url",
            code: "invalid_format",
            i18nKey: "errors.validation.invalid_format",
            params: { format: "url" },
          },
          { path: "url", code: "custom", i18nKey: "errors.validation.custom" },
        ]}
      >
        <NativeInput kind="text" id="url" name="url" value="abc" onChange={noop} />
      </NativeField>,
    );
    expect(screen.getByRole("alert").children).toHaveLength(1);
  });
});

describe("a text field with format url", () => {
  test("gets the address keyboard, no capital first letter and no autocorrect", () => {
    render(
      <NativeField id="site" label="Website">
        <NativeInput kind="text" id="site" name="site" value="" format="url" onChange={noop} />
      </NativeField>,
    );
    const input = screen.getByRole("textbox", { name: "Website" });
    expect(input.getAttribute("type")).toBe("url");
    expect(input.getAttribute("autocapitalize")).toBe("none");
    expect(input.getAttribute("autocorrect")).toBe("off");
  });

  test("a plain text field keeps the default keyboard", () => {
    render(
      <NativeField id="name" label="Name">
        <NativeInput kind="text" id="name" name="name" value="" onChange={noop} />
      </NativeField>,
    );
    const input = screen.getByRole("textbox", { name: "Name" });
    expect(input.getAttribute("type")).not.toBe("url");
    expect(input.getAttribute("autocorrect")).toBe("on");
  });
});

describe("a multi-select shown as checkboxes", () => {
  test("is no card of its own: the name is a heading line above the rows", async () => {
    const { MultiSelectCheckboxes } = await import("../../components/multi-select-checkboxes.tsx");
    const { PrimitivesProvider } = await import("../../primitives.tsx");
    const { createStubPrimitives } = await import("../../testing.ts");
    const { NativeGrid, NativeGridCell } = await import("../grid.tsx");
    const { NativeButton } = await import("../button.tsx");
    const primitives = createStubPrimitives({
      Grid: NativeGrid,
      GridCell: NativeGridCell,
      Field: NativeField,
      Input: NativeInput,
      Button: NativeButton,
    });
    const { createStaticLocaleResolver, LocaleProvider } = await import("../../i18n.tsx");
    const { kumikoDefaultTranslations } = await import("../../i18n-defaults.ts");
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[kumikoDefaultTranslations]}
      >
        <PrimitivesProvider value={primitives}>
          <NativeField id="events" label="Ereignisse">
            <MultiSelectCheckboxes
              field={{
                field: "events",
                label: "Ereignisse",
                type: "multiSelect",
                value: ["a"],
                visible: true,
                readOnly: false,
                required: false,
              }}
              id="events"
              options={[
                ...["c", "d", "e", "f", "g"].map((value) => ({ value, label: value })),
                { value: "a", label: "Eröffnet" },
                { value: "b", label: "Geschlossen" },
              ]}
              value={["a"]}
              onChange={noop}
            />
          </NativeField>
        </PrimitivesProvider>
      </LocaleProvider>,
    );
    expect(screen.getAllByText("Ereignisse")).toHaveLength(1);
    screen.getByText("Eröffnet");
    const toggle = screen.getByTestId("events-select-all");
    const last = screen.getByText("Geschlossen");
    expect(screen.getByTestId("events-checkboxes").contains(toggle)).toBe(true);
    expect(last.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("settings fields that only inherit", () => {
  const inherited = {
    value: "x",
    source: "default" as const,
    levels: [
      {
        label: "Tenant",
        value: undefined,
        source: "tenant-row" as const,
        isActive: false,
        hasValue: false,
      },
      { label: "Default", value: "x", source: "default" as const, isActive: true, hasValue: true },
    ],
  };
  const overridden = {
    value: "y",
    source: "tenant-row" as const,
    levels: [
      {
        label: "Tenant",
        value: "y",
        source: "tenant-row" as const,
        isActive: true,
        hasValue: true,
      },
      { label: "Default", value: "x", source: "default" as const, isActive: false, hasValue: true },
    ],
  };

  test("an inherited field names its default under the row, an override keeps its own note", async () => {
    const { NativeConfigCascadeView } = await import("../config-display.tsx");
    const { NativeGrid, NativeGridCell } = await import("../grid.tsx");
    const cascadeOf = (cascade: typeof inherited | typeof overridden) => (
      <NativeConfigCascadeView cascade={cascade} screenScope="tenant" compact />
    );
    const field = (id: string, label: string, cascade: typeof inherited | typeof overridden) => (
      <NativeGridCell key={id}>
        <NativeField
          id={id}
          label={label}
          appendixPlacement="below-control"
          fieldAppendix={cascadeOf(cascade)}
        >
          <NativeInput kind="text" id={id} name={id} value="" onChange={noop} />
        </NativeField>
      </NativeGridCell>
    );
    render(
      <NativeGrid columns={1}>
        {field("a", "Text", inherited)}
        {field("b", "Link 1", inherited)}
        {field("c", "Link 2", overridden)}
      </NativeGrid>,
    );
    expect(screen.getAllByText("Default: x")).toHaveLength(2);
    expect(screen.getByRole("textbox", { name: "Text" }).getAttribute("placeholder")).toBeNull();
    // Only the overridden one keeps the cascade view with its note and reset.
    expect(screen.getAllByTestId("config-cascade")).toHaveLength(1);
  });
});

describe("NativeField label tap", () => {
  test("tapping the label of a multi-line input focuses the input", async () => {
    render(
      <NativeField id="body" label="Beschreibung">
        <NativeInput kind="textarea" id="body" name="body" value="" onChange={noop} />
      </NativeField>,
    );
    await userEvent.click(screen.getByText("Beschreibung"));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Beschreibung" }));
  });
});

function ReferenceText(_: { readonly field: { readonly readOnly: boolean } }): ReactNode {
  return <NativeText>Backup</NativeText>;
}

describe("NativeField required mark", () => {
  const field = (disabled: boolean) => (
    <NativeField id="title" label="Titel" required labelAppendix={<NativeText>i</NativeText>}>
      <NativeInput
        kind="text"
        id="title"
        name="title"
        value="x"
        onChange={noop}
        disabled={disabled}
      />
    </NativeField>
  );

  test("marks a value to be entered, not one nobody can change", () => {
    const view = render(field(false));
    screen.getByText("*");
    view.rerender(field(true));
    expect(screen.queryByText("*")).toBeNull();
  });

  test("a read-only reference shown as text carries no mark", () => {
    render(
      <NativeField id="monitor" label="Monitor" required>
        <ReferenceText field={{ readOnly: true }} />
      </NativeField>,
    );
    expect(screen.queryByText("*")).toBeNull();
  });
});

describe("a set reference", () => {
  test("can be emptied through its None row", async () => {
    const assignee = fieldOf(
      {
        name: "task",
        fields: { assignee: { type: "reference", entity: "shop:widget", labelField: "name" } },
      },
      "assignee",
      { assignee: "w1" },
    );
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { rows: [{ id: "w1", name: "Router" }], nextCursor: null },
      }),
    });
    const { changes } = showField(assignee, { dispatcher, primitives: { Input: NativeInput } });
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "None" }));
    expect(changes).toEqual([null]);
  });
});
