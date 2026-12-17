import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import type { DataTableCellEditor } from "../../data-table-view-types.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen, within } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { RowSelectionContext } = await import("../row-selection.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");
const { NativeButton } = await import("../button.tsx");
const { newDataNoticeProps } = await import("../../components/render-list-toolbar.tsx");
const { rowMutedFromField } = await import("../../components/render-list-row-tone.ts");

afterEach(cleanup);

const rowActions: DataTableProps["rowActions"] = [
  { id: "print", label: "Drucken", onTrigger: () => {} },
];

function titleStyle(name: string): CSSStyleDeclaration {
  return getComputedStyle(screen.getByText(name));
}

function rowBackground(id: string): string {
  return getComputedStyle(screen.getByTestId(`row-${id}`)).backgroundColor;
}

describe("a list with entries a reload would add and drop", () => {
  test("the notice names both counts and the dropped row stands grey but stays in the list", () => {
    const translate = (key: string, params?: Readonly<Record<string, unknown>>): string =>
      key === "kumiko.list.newData.addedAndRemoved"
        ? `Show ${String(params?.["added"])} new, ${String(params?.["removed"])} gone`
        : key;
    const { toolbarNotice, noticeAnnouncement } = newDataNoticeProps(NativeButton, translate, {
      added: 2,
      removed: 1,
      count: 3,
      removedIds: new Set(["l2"]),
      show: () => {},
    });
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={LEASE_ROWS}
        rowMuted={rowMutedFromField(undefined, new Set(["l2"]))}
        toolbarNotice={toolbarNotice}
      />,
    );
    expect(noticeAnnouncement).toBe("Show 2 new, 1 gone");
    screen.getByRole("button", { name: "Show 2 new, 1 gone" });
    expect(titleStyle("Jonas Weber").color).not.toBe(titleStyle("Anna Becker").color);
  });
});

describe("a muted, struck or filled row", () => {
  test("a row note leads the subtitle of its row only", () => {
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={LEASE_ROWS}
        rowNote={(row) => (row.id === "l2" ? "gone" : undefined)}
      />,
    );
    expect(screen.getAllByText("gone")).toHaveLength(1);
  });

  test("a muted row greys its title and a struck row also strikes it", () => {
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={LEASE_ROWS}
        rowMuted={(row) => row.id === "l2"}
        rowStruck={(row) => row.id === "l3"}
      />,
    );
    const plain = titleStyle("Anna Becker");
    const muted = titleStyle("Jonas Weber");
    const struck = titleStyle("Familie Yilmaz");
    expect(muted.color).not.toBe(plain.color);
    expect(struck.color).toBe(muted.color);
    expect(plain.textDecorationLine).not.toBe("line-through");
    expect(muted.textDecorationLine).not.toBe("line-through");
    expect(struck.textDecorationLine).toBe("line-through");
  });

  test("a struck row strikes its subtitle too", () => {
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={LEASE_ROWS}
        rowStruck={(r) => r.id === "l3"}
      />,
    );
    // The line's parts are nested texts; the strike sits on the line around them.
    const part = within(screen.getByTestId("row-l3")).getByText(/Gartenweg 4, Haus/);
    const line = part.parentElement?.parentElement ?? part;
    expect(getComputedStyle(line).textDecorationLine).toBe("line-through");
  });

  test("a filled row takes the tint of its tone, a plain row none", () => {
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={LEASE_ROWS}
        rowTone={(row) => (row.id === "l3" ? "warn" : undefined)}
        rowFill={() => true}
      />,
    );
    expect(rowBackground("l3")).not.toBe(rowBackground("l1"));
  });

  test("a filled row without a tone stays plain", () => {
    render(<NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS} rowFill={() => true} />);
    expect(rowBackground("l3")).toBe(rowBackground("l1"));
  });

  test("a selected row keeps the selection color even when its tone fills it", () => {
    render(
      <RowSelectionContext
        value={{ selecting: true, selectedIds: new Set(["l1", "l3"]), toggle: () => {} }}
      >
        <NativeDataTable
          columns={LEASE_COLUMNS}
          rows={LEASE_ROWS}
          rowActions={rowActions}
          rowTone={(row) => (row.id === "l3" ? "warn" : undefined)}
          rowFill={() => true}
        />
      </RowSelectionContext>,
    );
    expect(rowBackground("l3")).toBe(rowBackground("l1"));
  });
});

type MenuStubProps = {
  readonly actions: readonly { id: string; title: string; checked?: boolean; disabled?: boolean }[];
  readonly onPick: (id: string) => void;
  readonly children: ReactNode;
};

function MenuStub({ actions, onPick, children }: MenuStubProps): ReactNode {
  return (
    <div data-testid="menu-stub">
      {children}
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          role="menuitemradio"
          aria-checked={action.checked === true}
          disabled={action.disabled === true}
          onClick={() => onPick(action.id)}
        >
          {action.title}
        </button>
      ))}
    </div>
  );
}

const STATUS_OPTIONS = [
  { value: "active", label: "Laufend" },
  { value: "ended", label: "Beendet" },
] as const;

function statusEditor(patch: Partial<DataTableCellEditor> = {}): DataTableCellEditor {
  return {
    options: STATUS_OPTIONS,
    value: "active",
    required: true,
    placeholder: "Status wählen",
    ariaLabel: "Status ändern",
    onChange: () => {},
    ...patch,
  };
}

function renderEditable(
  editorOf: (rowId: string) => DataTableCellEditor,
  extra: Partial<DataTableProps> = {},
): void {
  render(
    <SystemControlsContext value={{ Menu: MenuStub }}>
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={LEASE_ROWS.slice(0, 2)}
        cellEditor={(row, field) => (field === "status" ? editorOf(row.id) : undefined)}
        {...extra}
      />
    </SystemControlsContext>,
  );
}

describe("a row that edits a column in place", () => {
  test("shows the current choice at the edge, named by the aria label", () => {
    renderEditable(() => statusEditor());
    const trigger = within(screen.getByTestId("row-l1")).getByRole("button", {
      name: "Status ändern",
    });
    expect(trigger.textContent).toContain("Laufend");
  });

  test("picking a choice changes the value and never opens the row", async () => {
    const onChange = mock((_value: string) => {});
    const onRowClick = mock(() => {});
    renderEditable(() => statusEditor({ onChange }), { onRowClick });
    const row = screen.getByTestId("row-l1");
    await userEvent.setup().click(within(row).getByRole("menuitemradio", { name: "Beendet" }));
    expect(onChange).toHaveBeenCalledWith("ended");
    await userEvent.setup().click(within(row).getByRole("button", { name: "Status ändern" }));
    expect(onRowClick).not.toHaveBeenCalled();
  });

  test("picking the current choice again writes nothing", async () => {
    const onChange = mock((_value: string) => {});
    renderEditable(() => statusEditor({ onChange }));
    const row = screen.getByTestId("row-l1");
    await userEvent.setup().click(within(row).getByRole("menuitemradio", { name: "Laufend" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  test("marks the chosen entry in the menu", () => {
    renderEditable(() => statusEditor());
    const row = screen.getByTestId("row-l1");
    expect(
      within(row).getByRole("menuitemradio", { name: "Laufend" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      within(row).getByRole("menuitemradio", { name: "Beendet" }).getAttribute("aria-checked"),
    ).toBe("false");
  });

  test("is locked while its write is in flight", () => {
    renderEditable((id) => statusEditor({ disabled: id === "l1" }));
    const locked = within(screen.getByTestId("row-l1")).getByRole("button", {
      name: "Status ändern",
    });
    const free = within(screen.getByTestId("row-l2")).getByRole("button", {
      name: "Status ändern",
    });
    expect(locked.hasAttribute("disabled") || locked.getAttribute("aria-disabled") === "true").toBe(
      true,
    );
    expect(free.hasAttribute("disabled") || free.getAttribute("aria-disabled") === "true").toBe(
      false,
    );
    expect(within(screen.getByTestId("row-l1")).queryByRole("menuitemradio")).toBeNull();
  });

  test("an empty choice shows the placeholder; the placeholder can be picked only when not required", () => {
    renderEditable((id) => statusEditor({ value: null, required: id === "l1" }));
    const first = within(screen.getByTestId("row-l1"));
    const second = within(screen.getByTestId("row-l2"));
    expect(first.getByRole("button", { name: "Status ändern" }).textContent).toContain(
      "Status wählen",
    );
    expect(
      first.getByRole("menuitemradio", { name: "Status wählen" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      second.getByRole("menuitemradio", { name: "Status wählen" }).hasAttribute("disabled"),
    ).toBe(false);
  });

  test("the edited column is not repeated in the subtitle", () => {
    // The column's own label for "active" is "Laufend"; the editor names it differently.
    renderEditable(() =>
      statusEditor({
        options: [
          { value: "active", label: "Aktiv" },
          { value: "ended", label: "Beendet" },
        ],
      }),
    );
    const row = within(screen.getByTestId("row-l1"));
    expect(row.getByRole("button", { name: "Status ändern" }).textContent).toContain("Aktiv");
    expect(row.queryByText("Laufend")).toBeNull();
  });

  test("cannot be operated while rows are being selected", () => {
    render(
      <RowSelectionContext value={{ selecting: true, selectedIds: new Set(), toggle: () => {} }}>
        <SystemControlsContext value={{ Menu: MenuStub }}>
          <NativeDataTable
            columns={LEASE_COLUMNS}
            rows={LEASE_ROWS.slice(0, 1)}
            rowActions={rowActions}
            cellEditor={(_row, field) => (field === "status" ? statusEditor() : undefined)}
          />
        </SystemControlsContext>
      </RowSelectionContext>,
    );
    const row = within(screen.getByTestId("row-l1"));
    expect(row.queryByRole("menuitemradio", { name: "Beendet" })).toBeNull();
    const trigger = row.getByRole("button", { name: "Status ändern" });
    expect(
      trigger.hasAttribute("disabled") || trigger.getAttribute("aria-disabled") === "true",
    ).toBe(true);
  });
});
