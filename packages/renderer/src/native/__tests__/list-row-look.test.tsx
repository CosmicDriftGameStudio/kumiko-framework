// What a row draws: tone, title line, lead sentence, time, and a column edited in place.
import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { newDataNoticeProps } from "../../components/render-list-toolbar.tsx";
import type { DataTableCellEditor } from "../../data-table-view-types.ts";
import { screen, within } from "../../web/__tests__/test-utils.tsx";
import { InlineRowsContext } from "../embedded-rows-context.ts";
import type { SystemMenuAction } from "../system-controls.ts";
import { LEASE_ROWS } from "../test-setup/lease-fixture.ts";
import { isDisabled, leaseTable, renderTable, type TableProps } from "./_list-stage.tsx";
import { renderNative } from "./native-test-utils.tsx";

const { NativeButton } = await import("../button.tsx");
const { rowMutedFromField } = await import("../../components/render-list-row-tone.ts");
const { RowSelectionContext } = await import("../row-selection.ts");

const text = (field: string) => ({ field, label: field, type: "text", sortable: false }) as const;
const rowActions = [{ id: "print", label: "Print", onTrigger: () => {} }];
const styleOf = (name: string) => getComputedStyle(screen.getByText(name));
const inRow = (id: string) => within(screen.getByTestId(`row-${id}`));

const whileSelecting = (ids: readonly string[], table: ReactNode) => (
  <RowSelectionContext value={{ selecting: true, selectedIds: new Set(ids), toggle: () => {} }}>
    {table}
  </RowSelectionContext>
);

describe("a muted, struck or filled row", () => {
  test("the new-data notice names both counts, the dropped row stays in the list, grey", () => {
    const translate = (key: string, params?: Readonly<Record<string, unknown>>): string =>
      key === "kumiko.list.newData.addedAndRemoved"
        ? `Show ${String(params?.["added"])} new, ${String(params?.["removed"])} gone`
        : key;
    const removedIds = new Set(["l2"]);
    const { toolbarNotice, noticeAnnouncement } = newDataNoticeProps(NativeButton, translate, {
      added: 2,
      removed: 1,
      count: 3,
      removedIds,
      show: () => {},
    });
    renderTable({ rowMuted: rowMutedFromField(undefined, removedIds), toolbarNotice });
    expect(noticeAnnouncement).toBe("Show 2 new, 1 gone");
    screen.getByRole("button", { name: "Show 2 new, 1 gone" });
    expect(styleOf("Jonas Weber").color).not.toBe(styleOf("Anna Becker").color);
  });

  test("a row note leads the subtitle of its row only", () => {
    renderTable({ rowNote: (row) => (row.id === "l2" ? "gone" : undefined) });
    expect(screen.getAllByText("gone")).toHaveLength(1);
    inRow("l2").getByText("gone");
  });

  test("a muted row greys its title, a struck row also strikes it and its subtitle", () => {
    renderTable({ rowMuted: (row) => row.id === "l2", rowStruck: (row) => row.id === "l3" });
    const [plain, muted, struck] = ["Anna Becker", "Jonas Weber", "Familie Yilmaz"].map(styleOf);
    expect(muted?.color).not.toBe(plain?.color);
    expect(struck?.color).toBe(muted?.color);
    expect(plain?.textDecorationLine).not.toBe("line-through");
    expect(muted?.textDecorationLine).not.toBe("line-through");
    expect(struck?.textDecorationLine).toBe("line-through");
    // The line's parts are nested texts; the strike sits on the line around them.
    const line = inRow("l3").getByText(/Gartenweg 4, Haus/).parentElement?.parentElement;
    expect(getComputedStyle(line as HTMLElement).textDecorationLine).toBe("line-through");
  });

  test("a sub-row between the rows of the list is greyed and struck too", () => {
    renderNative(
      <InlineRowsContext value={true}>
        {leaseTable({ rowStruck: (row) => row.id === "l3" })}
      </InlineRowsContext>,
    );
    expect(styleOf("Familie Yilmaz").textDecorationLine).toBe("line-through");
    expect(styleOf("Familie Yilmaz").color).not.toBe(styleOf("Anna Becker").color);
  });

  const warnRow = (row: { readonly id: string }) => (row.id === "l3" ? "warn" : undefined);
  const filled = { rowActions, rowFill: () => true };
  test.each([
    ["takes the tint of its tone", leaseTable({ ...filled, rowTone: warnRow }), true],
    ["stays plain without a tone", leaseTable(filled), false],
    [
      "keeps the selection color while selected",
      whileSelecting(["l1", "l3"], leaseTable({ ...filled, rowTone: warnRow })),
      false,
    ],
  ])("a filled row %s", (_name, table, tinted) => {
    renderNative(table);
    const [plain, toned] = ["row-l1", "row-l3"].map(
      (id) => getComputedStyle(screen.getByTestId(id)).backgroundColor,
    );
    expect(toned !== plain).toBe(tinted);
  });
});

test("a row without a state keeps the tile's room beside rows that have one", () => {
  const columns = [text("tenant")];
  renderTable({ columns, rowTone: (row) => (row.id === "l1" ? "warn" : undefined) });
  inRow("l1").getByTestId("row-tile");
  inRow("l2").getByTestId("row-tile-slot");
});

test("a list without any state reserves no tile room", () => {
  renderTable({ columns: [text("tenant")] });
  expect(screen.queryByTestId("row-tile-slot")).toBeNull();
});

test("a long title takes a second line", () => {
  renderTable();
  expect(styleOf("Anna Becker").whiteSpace).not.toBe("nowrap");
});

test("the time of a row is the clock time today and a short date on an older day", () => {
  const now = Date.now();
  const oldDay = "2020-01-05T10:00:00Z";
  const format = (at: number, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(undefined, options).format(at);
  renderTable({
    columns: [text("title"), { ...text("at"), type: "timestamp", cardTime: true }],
    rows: [
      { id: "a", values: { title: "Heute", at: new Date(now).toISOString() } },
      { id: "b", values: { title: "Alt", at: oldDay } },
    ],
  });
  const clock = format(now, { hour: "2-digit", minute: "2-digit" });
  expect(screen.getAllByText(clock)).toHaveLength(1);
  expect(screen.getAllByText(format(Date.parse(oldDay), { dateStyle: "short" }))).toHaveLength(1);
});

function MenuStub(props: {
  readonly actions: readonly SystemMenuAction[];
  readonly onPick: (id: string) => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div>
      {props.children}
      {props.actions.map((action) => (
        <button
          key={action.id}
          type="button"
          role="menuitemradio"
          aria-checked={action.checked === true}
          disabled={action.disabled === true}
          onClick={() => props.onPick(action.id)}
        >
          {action.title}
        </button>
      ))}
    </div>
  );
}

const STATUS_EDITOR: DataTableCellEditor = {
  options: [
    { value: "active", label: "Laufend" },
    { value: "ended", label: "Beendet" },
  ],
  value: "active",
  required: true,
  placeholder: "Status wählen",
  ariaLabel: "Status ändern",
  onChange: () => {},
};

describe("a row with a lead column", () => {
  const SENTENCE = "Ends in 24 days, no handover date";
  const lead = { ...text("todo"), hint: { emptyLabel: "", reasonLabel: "" } };
  const columns = [{ ...text("tenant"), highlighted: true }, lead, text("unit")];
  const anna = { tenant: "Anna Schneider", todo: SENTENCE, unit: "WE-03" };
  const rows = [{ id: "l1", values: anna }];
  const page = () => document.body.textContent ?? "";

  test("shows the sentence in full between the title and the meta line", () => {
    renderTable({ columns, rows });
    expect(screen.getByTestId("row-lead").textContent).toBe(SENTENCE);
    expect(page()).toMatch(/Anna Schneider.*Ends in 24 days.*WE-03/s);
  });

  test("a blank or missing lead draws nothing and the row stays as it was", () => {
    renderTable({
      columns,
      rows: [
        { id: "l2", values: { tenant: "Erika Muster", todo: "   ", unit: "WE-02" } },
        { id: "l3", values: { tenant: "Lisa Hoffmann", unit: "WE-01" } },
      ],
    });
    expect(screen.queryByTestId("row-lead")).toBeNull();
    for (const kept of ["Erika Muster", "WE-02", "WE-01"]) expect(page()).toContain(kept);
  });

  test("uses the short sentence of the phone card when the hint has one", () => {
    const short = { ...lead, hint: { ...lead.hint, narrowField: "todoShort" } };
    renderTable({
      columns: [...columns.slice(0, 1), short, ...columns.slice(2)],
      rows: [{ id: "l1", values: { ...anna, todoShort: "Ends soon" } }],
    });
    expect(screen.getByTestId("row-lead").textContent).toBe("Ends soon");
  });

  test("edited in place it is not also written as the sentence under the title", () => {
    const cellEditor = (_row: unknown, field: string) =>
      field === "todo" ? STATUS_EDITOR : undefined;
    renderTable({ columns, rows, cellEditor }, { controls: { Menu: MenuStub } });
    screen.getByLabelText("Status ändern");
    expect(screen.queryByTestId("row-lead")).toBeNull();
    expect(page()).not.toContain("Ends in 24 days");
  });
});

describe("a row that edits a column in place", () => {
  type EditorPatch = Partial<DataTableCellEditor>;
  const editable = (patchOf: (rowId: string) => EditorPatch, props: TableProps = {}) =>
    leaseTable({
      rows: LEASE_ROWS.slice(0, 2),
      cellEditor: (row, field) =>
        field === "status" ? { ...STATUS_EDITOR, ...patchOf(row.id) } : undefined,
      ...props,
    });
  const renderEditable = (table: ReactNode) =>
    renderNative(table, { controls: { Menu: MenuStub } });
  const trigger = (id = "l1") => inRow(id).getByRole("button", { name: "Status ändern" });
  const choice = (name: string, id = "l1") => inRow(id).getByRole("menuitemradio", { name });

  test("shows the current choice at the edge and marks it in the menu", () => {
    renderEditable(editable(() => ({})));
    expect(trigger().textContent).toContain("Laufend");
    expect(choice("Laufend").getAttribute("aria-checked")).toBe("true");
    expect(choice("Beendet").getAttribute("aria-checked")).toBe("false");
  });

  test("picking another choice writes it, the current one nothing; no row opens", async () => {
    const onChange = mock((_value: string) => {});
    const onRowClick = mock(() => {});
    renderEditable(editable(() => ({ onChange }), { onRowClick }));
    const user = userEvent.setup();
    await user.click(choice("Laufend"));
    expect(onChange).not.toHaveBeenCalled();
    await user.click(choice("Beendet"));
    expect(onChange).toHaveBeenCalledWith("ended");
    await user.click(trigger());
    expect(onRowClick).not.toHaveBeenCalled();
  });

  test("is locked while its write is in flight", () => {
    renderEditable(editable((id) => ({ disabled: id === "l1" })));
    expect(isDisabled(trigger("l1"))).toBe(true);
    expect(isDisabled(trigger("l2"))).toBe(false);
    expect(inRow("l1").queryByRole("menuitemradio")).toBeNull();
  });

  test("an empty choice shows the placeholder, which only an optional field can pick", () => {
    renderEditable(editable((id) => ({ value: null, required: id === "l1" })));
    expect(trigger().textContent).toContain("Status wählen");
    expect(choice("Status wählen", "l1").hasAttribute("disabled")).toBe(true);
    expect(choice("Status wählen", "l2").hasAttribute("disabled")).toBe(false);
  });

  test("the edited column is not repeated in the subtitle", () => {
    // The column's own label for "active" is "Laufend"; the editor names it differently.
    renderEditable(editable(() => ({ options: [{ value: "active", label: "Aktiv" }] })));
    expect(trigger().textContent).toContain("Aktiv");
    expect(inRow("l1").queryByText("Laufend")).toBeNull();
  });

  test("cannot be operated while rows are being selected", () => {
    renderEditable(
      whileSelecting(
        [],
        editable(() => ({}), { rowActions }),
      ),
    );
    expect(inRow("l1").queryByRole("menuitemradio", { name: "Beendet" })).toBeNull();
    expect(isDisabled(trigger())).toBe(true);
  });
});
