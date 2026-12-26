import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { EmbeddedListColumn, EmbeddedListInputProps } from "../../embedded-list-types.ts";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeStepBar, NativeStepList, NativeRecordSteps, NativeWizardStepGroup } = await import(
  "../step-guidance.tsx"
);
const { NativeRecordBreadcrumb, NativeRecordSummary } = await import("../record-guidance.tsx");
const { NativeEmbeddedListInput } = await import("../embedded-list-input.tsx");

afterEach(cleanup);

describe("StepBar native", () => {
  const steps = ["Company", "Industry", "Team"];

  test("shows the compact progress label and no step rows without a selection handler", () => {
    render(<NativeStepBar steps={steps} currentIndex={1} compactLabel="Step 2 of 3 · Industry" />);
    screen.getByText("Step 2 of 3 · Industry");
    expect(screen.queryByText("Company")).toBeNull();
  });

  test("done steps are pressable and carry a check; current and upcoming are not", async () => {
    const user = userEvent.setup();
    const onStepSelect = mock((_index: number) => {});
    render(
      <NativeStepBar
        steps={steps}
        currentIndex={1}
        compactLabel="Step 2 of 3"
        onStepSelect={onStepSelect}
      />,
    );
    expect(screen.getAllByText("✓")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Industry" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Team" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Company" }));
    expect(onStepSelect).toHaveBeenCalledWith(0);
  });

  test("selectableSteps all makes every other step a jump target", async () => {
    const user = userEvent.setup();
    const onStepSelect = mock((_index: number) => {});
    render(
      <NativeStepBar
        steps={steps}
        currentIndex={0}
        compactLabel="Step 1 of 3"
        onStepSelect={onStepSelect}
        selectableSteps="all"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Team" }));
    expect(onStepSelect).toHaveBeenCalledWith(2);
  });
});

describe("StepList native", () => {
  test("shows title, description and status; an ok status reads as done", () => {
    render(
      <NativeStepList
        items={[
          { id: "a", title: "Upload", status: "Done", statusTone: "ok", description: "All files" },
          { id: "b", title: "Review", status: "Open" },
        ]}
      />,
    );
    screen.getByText("Upload");
    screen.getByText("All files");
    screen.getByText("Done");
    screen.getByText("Open");
    expect(screen.getAllByText("✓")).toHaveLength(1);
    screen.getByText("2");
  });
});

describe("RecordSteps native", () => {
  const base = { title: "Next steps", emptyLabel: "Nothing to do", reasonLabel: "Why" };

  test("an empty list shows the empty label", () => {
    render(<NativeRecordSteps {...base} items={[]} />);
    screen.getByText("Nothing to do");
  });

  test("marks done and open steps and renders the actions", () => {
    render(
      <NativeRecordSteps
        {...base}
        items={[
          { id: "1", title: "Sign", done: true },
          { id: "2", title: "Send", detail: "To the client", done: false, actions: <>Go</> },
        ]}
      />,
    );
    screen.getByText("Sign");
    screen.getByText("To the client");
    screen.getByText("Go");
    expect(screen.getAllByText("✓")).toHaveLength(1);
    expect(screen.getAllByText("○")).toHaveLength(1);
  });

  test("the reason stays closed until its toggle is pressed", async () => {
    const user = userEvent.setup();
    render(
      <NativeRecordSteps {...base} items={[{ id: "1", title: "Sign", reason: "Required" }]} />,
    );
    expect(screen.queryByText("Required")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Why" }));
    screen.getByText("Required");
    await user.click(screen.getByRole("button", { name: "Why" }));
    expect(screen.queryByText("Required")).toBeNull();
  });
});

describe("WizardStepGroup native", () => {
  test("a hidden step stays mounted but is marked hidden", () => {
    render(
      <>
        <NativeWizardStepGroup hidden>
          <>Step one</>
        </NativeWizardStepGroup>
        <NativeWizardStepGroup hidden={false}>
          <>Step two</>
        </NativeWizardStepGroup>
      </>,
    );
    expect(screen.getByText("Step one").closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByText("Step two").closest('[aria-hidden="true"]')).toBeNull();
  });
});

describe("Record breadcrumb and summary native", () => {
  test("items show in order with separators; only linked items are pressable", async () => {
    const user = userEvent.setup();
    const onPress = mock(() => {});
    render(
      <NativeRecordBreadcrumb
        ariaLabel="Path"
        items={[{ label: "Customers", link: { href: "/customers", onPress } }, { label: "Acme" }]}
      />,
    );
    screen.getByRole("navigation", { name: "Path" });
    screen.getByText("Acme");
    expect(screen.getAllByText("›", { exact: false })).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "Acme" })).toBeNull();
    await user.click(screen.getByRole("link", { name: "Customers" }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test("entries with the same label all render and React sees no duplicate keys", () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <>
          <NativeRecordBreadcrumb
            ariaLabel="Path"
            items={[{ label: "Flat 1" }, { label: "Flat 1" }, { label: "Flat 1" }]}
          />
          <NativeStepBar
            steps={["Check", "Check", "Done"]}
            currentIndex={2}
            compactLabel="Step 3 of 3"
            onStepSelect={() => {}}
          />
        </>,
      );
      expect(screen.getAllByText("Flat 1")).toHaveLength(3);
      expect(screen.getAllByText("Check")).toHaveLength(2);
      const keyWarnings = consoleError.mock.calls.filter((call) =>
        String(call[0]).includes("same key"),
      );
      expect(keyWarnings).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });

  test("the summary shows its sentence", () => {
    render(<NativeRecordSummary text="Invoice is overdue" tone="bad" />);
    screen.getByText("Invoice is overdue");
  });
});

describe("EmbeddedListInput native", () => {
  const columns: readonly EmbeddedListColumn[] = [
    { field: "name", label: "Name", type: "text", required: true, derived: false },
    { field: "qty", label: "Quantity", type: "number", required: false, derived: false },
  ];

  function listProps(overrides: Partial<EmbeddedListInputProps> = {}): EmbeddedListInputProps {
    return {
      id: "items",
      columns,
      rows: [
        { name: "Apple", qty: 3 },
        { name: "Pear", qty: 5 },
      ],
      onCellChange: () => {},
      onAddRow: () => {},
      onRemoveRow: () => {},
      onDuplicateRow: () => {},
      onMoveRow: () => {},
      addLabel: "Add item",
      actionsLabel: "Actions",
      removeLabel: "Remove item",
      duplicateLabel: "Duplicate item",
      moveUpLabel: "Move up",
      moveDownLabel: "Move down",
      emptyLabel: "No items",
      emptyCtaLabel: "Add first item",
      ...overrides,
    };
  }

  test("rows show their main value and the other values as a line", () => {
    render(<NativeEmbeddedListInput {...listProps()} />);
    screen.getByText("Apple");
    screen.getByText("Quantity: 3");
    screen.getByText("Pear");
    screen.getByRole("button", { name: "Add Name" });
  });

  test("an empty list offers only the add button, named after the first column", async () => {
    const user = userEvent.setup();
    const onAddRow = mock(() => {});
    render(<NativeEmbeddedListInput {...listProps({ rows: [], onAddRow })} />);
    expect(screen.queryByText("No items")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add Name" }));
    expect(onAddRow).toHaveBeenCalledTimes(1);
  });

  test("the add row is blocked at maxItems and absent for fixed or disabled lists", () => {
    const { rerender } = render(<NativeEmbeddedListInput {...listProps({ maxItems: 2 })} />);
    expect(screen.getByRole("button", { name: "Add Name" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    rerender(<NativeEmbeddedListInput {...listProps({ fixedRows: true })} />);
    expect(screen.queryByRole("button", { name: "Add Name" })).toBeNull();
    rerender(<NativeEmbeddedListInput {...listProps({ disabled: true })} />);
    expect(screen.queryByRole("button", { name: "Add Name" })).toBeNull();
  });

  test("an empty list without the add button says so, one with the button does not", () => {
    const { rerender } = render(<NativeEmbeddedListInput {...listProps({ rows: [] })} />);
    const { emptyLabel } = listProps();
    expect(screen.queryByText(emptyLabel)).toBeNull();
    rerender(<NativeEmbeddedListInput {...listProps({ rows: [], disabled: true })} />);
    screen.getByText(emptyLabel);
  });

  test("opening a row shows its fields; typing reports the cell change", async () => {
    const user = userEvent.setup();
    const onCellChange = mock((_row: number, _field: string, _value: unknown) => {});
    render(<NativeEmbeddedListInput {...listProps({ onCellChange })} />);
    await user.click(screen.getByText("Pear"));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "s");
    expect(onCellChange).toHaveBeenLastCalledWith(1, "name", "Pears");
  });

  test("a hidden column shows no field in the row sheet", async () => {
    const user = userEvent.setup();
    const hiding = columns.map((column) =>
      column.field === "qty" ? { ...column, isHiddenInRow: () => true } : column,
    );
    render(<NativeEmbeddedListInput {...listProps({ columns: hiding })} />);
    await user.click(screen.getByText("Apple"));
    screen.getByRole("textbox", { name: "Name" });
    expect(screen.queryByRole("textbox", { name: "Quantity" })).toBeNull();
  });

  test("the row sheet removes and duplicates the opened row", async () => {
    const user = userEvent.setup();
    const onRemoveRow = mock((_index: number) => {});
    const onDuplicateRow = mock((_index: number) => {});
    render(<NativeEmbeddedListInput {...listProps({ onRemoveRow, onDuplicateRow })} />);
    await user.click(screen.getByText("Pear"));
    await user.click(screen.getByRole("button", { name: "Duplicate item" }));
    expect(onDuplicateRow).toHaveBeenCalledWith(1);
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(onRemoveRow).toHaveBeenCalledWith(1);
  });

  test("moving the opened row reports from and to", async () => {
    const user = userEvent.setup();
    const onMoveRow = mock((_from: number, _to: number) => {});
    render(<NativeEmbeddedListInput {...listProps({ onMoveRow })} />);
    await user.click(screen.getByText("Apple"));
    expect(screen.queryByRole("button", { name: "Move up" })).toBeNull();
    screen.getByRole("button", { name: "Done" });
    await user.click(screen.getByRole("button", { name: "Move down" }));
    expect(onMoveRow).toHaveBeenCalledWith(0, 1);
  });

  test("a single row without a value is titled by its first column and offers no reordering", async () => {
    const user = userEvent.setup();
    const rows = [{ name: "", qty: "" }];
    render(<NativeEmbeddedListInput {...listProps({ rows })} />);
    await user.click(screen.getByText("Name"));
    screen.getByRole("heading", { name: "Name" });
    for (const name of ["Duplicate item", "Move up", "Move down"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  test("totals show formatted values", () => {
    render(
      <NativeEmbeddedListInput
        {...listProps({ totals: [{ field: "qty", label: "Total quantity", value: 8 }] })}
      />,
    );
    screen.getByText("Total quantity");
    screen.getByText("8");
  });
});
