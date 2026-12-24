import { describe, expect, mock, test } from "bun:test";
import { ACTIONS_CONTENT_ATTRIBUTE } from "../primitives/data-table/actions-column.tsx";
import { cardToneClass, rowToneClass } from "../primitives/row-tone-classes.ts";
import { classesOf } from "./_primitives-helpers.tsx";
import {
  absent,
  byId,
  col,
  mountTable,
  PHONE,
  rowsOf,
  styledBy,
  type TableProps,
  viewOptions,
  WIDE,
} from "./_table-stage.tsx";
import { click, fireEvent, restoreViewportWidthAfterEach, screen, within } from "./test-utils.tsx";

restoreViewportWidthAfterEach();

const archive = { id: "archive", label: "Archive", onTrigger: () => {} };

describe("DataTable row tone", () => {
  const mountToned = (props: Partial<TableProps> = {}) =>
    mountTable({ rowTone: () => "bad", rowActions: [archive], ...props });
  const rowClass = () => document.querySelector('tr[data-tone="bad"]')?.className;

  test("a toned row draws a left stripe on its first cell and no background tint", () => {
    mountToned();
    expect(rowClass()).toContain("inset_4px_0_0_var(--row-stripe)");
    expect(rowClass()).toContain("[--row-stripe:var(--color-status-bad)]");
    expect(rowClass()).not.toContain("bg-status-bad");
  });

  test("the stripe survives the own box-shadow of a pinned first column", () => {
    mountToned({ view: viewOptions({ pins: { name: "left" }, onPinsChange: () => {} }) });
    expect(byId("cell-r1-name").style.boxShadow).toContain("var(--row-stripe");
    expect(rowClass()).toContain("[--row-stripe:var(--color-status-bad)]");
  });

  test("the sticky actions cell stays an opaque surface under a toned row", () => {
    mountToned();
    const actionsClass = byId("cell-r1-actions").className;
    expect(actionsClass).toContain("md:bg-[var(--table-surface,var(--color-background))]");
    // Only the hover state is mixed, so the resting cell stays opaque and the hover shows in it too.
    expect(actionsClass).not.toMatch(/(^|\s)md:bg-\[color-mix/);
    expect(actionsClass).toContain("md:group-hover/data-row:bg-[color-mix");
  });

  test("a filled row is tinted 4 % into the card colour and draws no stripe", () => {
    mountToned({ rowFill: () => true });
    expect(rowClass()).not.toContain("--row-stripe");
    expect(rowClass()).toContain("var(--color-status-bad)_4%,var(--color-card)");
    expect(rowClass()).toContain("[&_select]:border-status-bad");
  });

  test("neutral draws no table stripe; a card has a real left border in its tone color", () => {
    expect([rowToneClass("neutral"), rowToneClass(undefined)]).toEqual(["", ""]);
    expect(cardToneClass("neutral")).toContain("before:bg-border-strong");
    expect(cardToneClass("warn")).toContain("before:w-[3px]");
    expect(cardToneClass("warn")).toContain("before:bg-status-warn");
  });
});

const columns = [col("name"), col("car")];
const offers = rowsOf(
  { name: "Gone offer", car: "Opel", gone: true },
  { name: "Open offer", car: "Skoda", gone: false },
);
const isGone = (row: (typeof offers)[number]) => row.values["gone"] === true;
const undo = { id: "undo", label: "Undo", display: "button", onTrigger: () => {} } as const;

describe("DataTable rowStruck", () => {
  test("a struck row draws its cells muted and line-through, other rows stay untouched", () => {
    mountTable({ columns, rows: offers, rowStruck: isGone });
    expect(classesOf("cell-r1-car")).toContain("line-through");
    expect(classesOf("cell-r1-car")).toContain("text-muted-foreground");
    expect(byId("cell-r2-car").className).not.toContain("line-through");
  });

  test("on cards the text of a struck row is line-through, its actions and other cards are not", () => {
    mountTable({ columns, rows: offers, rowStruck: isGone, rowActions: [undo] }, PHONE);
    // Decoration does not pass into inline-block/inline-flex parts (pills, emphasized lead), so the
    // wrapper strikes all descendants, not just its children.
    expect(styledBy("Gone offer", "**:line-through")).not.toBeNull();
    expect(styledBy("Open offer", "line-through")).toBeNull();
    expect(byId("row-r1-card-buttons").closest("[class*='line-through']")).toBeNull();
  });
});

describe("DataTable rowNote", () => {
  const noted: Partial<TableProps> = {
    columns,
    rows: offers,
    rowMuted: isGone,
    rowNote: (row) => (isGone(row) ? "gone" : undefined),
  };

  test("the note stands once, in the first cell of its row, and the row loses its colours", () => {
    mountTable(noted);
    const texts = ["cell-r1-name", "cell-r1-car", "cell-r2-name"].map((id) => byId(id).textContent);
    expect(texts).toEqual(["Gone offergone", "Opel", "Open offer"]);
    expect(byId("cell-r1-car").className).toContain("grayscale");
    expect(byId("cell-r2-car").className).not.toContain("grayscale");
    expect(byId("cell-r1-car").closest(".row-hatch")).not.toBeNull();
    expect(byId("cell-r2-car").closest(".row-hatch")).toBeNull();
  });

  test("on cards the note stands beside the title of its row only", () => {
    mountTable(noted, PHONE);
    const note = screen.getByText("gone");
    expect(note.parentElement?.parentElement?.textContent).toContain("Gone offer");
    for (const look of ["grayscale", "row-hatch"]) {
      expect(styledBy("gone", look)).not.toBeNull();
      expect(styledBy("Open offer", look)).toBeNull();
    }
  });
});

describe("DataTable rowMuted", () => {
  const todoColumns = [col("name"), col("todo", { emphasis: true })];
  const withTodo = rowsOf(
    { name: "Gone offer", todo: "Call back", gone: true },
    { name: "Open offer", todo: "Send", gone: false },
  );
  const muted = { columns: todoColumns, rows: withTodo, rowMuted: isGone };

  test("mutes the cells of its row; an emphasis cell keeps its bold foreground text", () => {
    mountTable(muted);
    expect(classesOf("cell-r1-name")).toContain("text-muted-foreground");
    expect(classesOf("cell-r2-name")).not.toContain("text-muted-foreground");
    expect(classesOf("cell-r1-todo")).toContain("font-semibold");
    expect(classesOf("cell-r1-todo")).toContain("text-foreground");
    expect(classesOf("cell-r1-todo")).not.toContain("text-muted-foreground");
  });

  test("mutes the clickable title too", () => {
    mountTable({ ...muted, onRowClick: mock(), rowActions: [{ ...archive, rowClick: true }] });
    const title = screen.getByRole("button", { name: "Gone offer" });
    expect(title.className).not.toContain("text-foreground");
    expect(classesOf("cell-r1-name")).toContain("text-muted-foreground");
    expect(classesOf("cell-r1-todo")).toContain("text-foreground");
  });

  test("on cards the whole text is grey, the lead sentence too; the other card is not", () => {
    mountTable(muted, PHONE);
    expect(styledBy("Gone offer", "[&_.text-foreground]:text-muted-foreground")).not.toBeNull();
    expect(styledBy("Open offer", "[&_.text-foreground]:text-muted-foreground")).toBeNull();
    expect(byId("cell-r1-todo").className).not.toContain("text-primary");
    expect(byId("cell-r2-todo").className).toContain("text-primary");
  });

  test("a muted card without further values gets no extra line, so its title does not move", () => {
    const rowActions = [{ ...archive }];
    mountTable({ columns: [col("name")], rows: offers, rowMuted: isGone, rowActions }, PHONE);
    expect(byId("row-r1").childElementCount).toBe(byId("row-r2").childElementCount);
  });

  test.each(["rowMuted", "rowStruck"])(
    "%s: the picture of a card stays beside its text",
    (look) => {
      const photo = col("photo", { type: "file", fileDisplay: { kind: "image" } });
      const rows = rowsOf({ name: "Gone offer", photo: "f1" });
      mountTable({ columns: [col("name"), photo], rows, [look]: () => true }, PHONE);
      expect(byId("card-image-r1").parentElement?.className).toContain("contents");
    },
  );
});

describe("DataTable actions cell", () => {
  const sizes = { widths: { name: 200, city: 150 }, minWidths: { name: 120, city: 100 } };

  function mountActions(sized: boolean) {
    const onRowClick = mock();
    const view = viewOptions(sized ? sizes : {});
    mountTable({ onRowClick, rowActions: [archive], view });
    return onRowClick;
  }

  test.each([
    ["with sized columns opens the row", true, 1],
    ["without sized columns does not open the row", false, 0],
  ])("a click on the empty cell %s", (_name, sized, opened) => {
    const onRowClick = mountActions(sized);
    const cell = byId("cell-r1-actions");
    expect(cell.querySelectorAll(`[${ACTIONS_CONTENT_ATTRIBUTE}]`)).toHaveLength(opened);
    fireEvent.click(cell);
    expect(onRowClick).toHaveBeenCalledTimes(opened);
  });

  test("a click on the row menu button does not open the row", () => {
    const onRowClick = mountActions(true);
    fireEvent.click(within(byId("row-r1")).getByRole("button", { name: "More actions" }));
    expect(onRowClick).not.toHaveBeenCalled();
  });
});

describe("DataTable rowActionLink column", () => {
  const linkFor = () => ({ href: "/x", onPress: () => {} });
  const linked = {
    columns: [col("name"), col("act", { rowActionLink: true, linkFor })],
    rows: rowsOf({ name: "Alpha", act: "Reply" }),
  };
  const sticky = (testId: string) => byId(testId).className.includes("md:sticky");

  test("header and cell pin to the right edge from md", () => {
    mountTable(linked);
    expect(["column-act", "cell-r1-act", "column-name"].map(sticky)).toEqual([true, true, false]);
    expect(classesOf("column-act")).toContain("md:right-0");
  });

  test("stays in flow beside a table-actions column", () => {
    mountTable({ ...linked, rowActions: [archive] });
    expect(["column-act", "cell-r1-act"].map(sticky)).toEqual([false, false]);
  });
});

describe("DataTable rowActionMode", () => {
  const open = { id: "open", label: "Open", display: "button", onTrigger: mock() } as const;
  const actions = { rowActionMode: "menu", rowActions: [open, archive] } as const;
  const noKebab = () => absent("row-r1-actions-menu");

  test("menu: the table puts every action in the kebab", () => {
    mountTable(actions);
    expect(noKebab()).toBe(false);
    expect(absent("row-r1-action-open")).toBe(true);
  });

  test.each([
    ["with a row target draws no kebab", mock(), true],
    ["without a row target keeps its kebab", undefined, false],
  ])("menu: a phone card %s", (_name, onRowClick, withoutKebab) => {
    mountTable({ ...actions, onRowClick }, PHONE);
    expect(noKebab()).toBe(withoutKebab);
  });

  const opener = {
    rowActions: [{ id: "open", label: "Open file", rowClick: true, onTrigger: mock() }],
    onRowClick: mock(),
  };

  test("menu: a row opener is the only kebab entry of every row", async () => {
    mountTable({ ...opener, rowActionMode: "menu" });
    byId("row-r2-actions-menu");
    await click(byId("row-r1-actions-menu"));
    await screen.findByTestId("row-r1-action-open");
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
  });

  test("adaptive: a row opener stays out of the row actions", () => {
    mountTable({ ...opener, rowActionMode: "adaptive" });
    expect(noKebab()).toBe(true);
    expect(absent("row-r1-action-open")).toBe(true);
  });

  test("an empty first cell of a clickable row shows its emptyPlaceholder", () => {
    const name = col("name", { emptyPlaceholder: "No name yet" });
    mountTable({ ...opener, columns: [name], rows: rowsOf({ name: "" }) }, WIDE);
    expect(within(byId("cell-r1-name")).getByRole("button").textContent).toContain("No name yet");
  });
});

describe("DataTable cellEditor", () => {
  function mountEditor(status: string | null, props: Partial<TableProps> = {}) {
    const onChange = mock();
    const options = ["open", "done"].map((value) => ({ value, label: value }));
    const editor = { options, value: status, required: true, placeholder: "—", onChange };
    mountTable({
      columns: [col("name"), col("status", { type: "select" })],
      rows: rowsOf({ name: "A", status }),
      cellEditor: (_row, field) =>
        field === "status" ? { ...editor, ariaLabel: "Status" } : undefined,
      ...props,
    });
    return {
      onChange,
      select: screen.getByRole<HTMLSelectElement>("combobox", { name: "Status" }),
    };
  }

  test("a select replaces the value, a choice reports the value and does not open the row", () => {
    const onRowClick = mock();
    const { select, onChange } = mountEditor("open", { onRowClick });
    expect(select.value).toBe("open");
    fireEvent.click(select);
    fireEvent.change(select, { target: { value: "done" } });
    expect(onChange.mock.calls).toEqual([["done"]]);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  test("an empty required value shows the placeholder as an error", () => {
    const { select } = mountEditor(null);
    expect(select.getAttribute("aria-invalid")).toBe("true");
    expect(select.selectedOptions[0]?.textContent).toBe("—");
  });

  test("a struck row does not strike the edit cell through, its other cells stay struck", () => {
    mountEditor("open", { rowStruck: () => true });
    expect(byId("cell-r1-status").className).not.toContain("line-through");
    expect(classesOf("cell-r1-name")).toContain("line-through");
  });
});
