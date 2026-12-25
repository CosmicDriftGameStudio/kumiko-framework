// DataTable below the 768px breakpoint. A table there scrolls its columns out of reach without a
// visible hint, so every row becomes a card: all columns as values, actions always visible, and a
// native <select> for sorting, which has no column header to click on down here.
//
// happy-dom's real innerWidth backs the matchMedia query of useIsNarrowViewport, no mock needed.

import { beforeEach, describe, expect, mock, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { defaultPrimitives } from "../primitives/index.tsx";
import { cellOf } from "./_render-list-stage.tsx";
import { type Column, col, PHONE, type TableProps } from "./_table-stage.tsx";
import {
  click,
  fireEvent,
  precedes,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  within,
} from "./test-utils.tsx";

const { DataTable } = defaultPrimitives;
type RowAction = NonNullable<TableProps["rowActions"]>[number];

const DESKTOP = 1024;

restoreViewportWidthAfterEach();
// Every test starts below the breakpoint; table-layout cases widen the viewport themselves.
beforeEach(() => setViewportWidth(PHONE));

const name = col("name");
const sortable = { sortable: true };
const COLUMNS = [col("name", sortable), col("email"), col("role", sortable)];
const ANNA = { name: "Anna", email: "anna@haendler.de", role: "Admin" };

const mountTable = (props: Partial<TableProps> = {}) =>
  render(<DataTable columns={COLUMNS} rows={[{ id: "u1", values: ANNA }]} testId="t" {...props} />);

/** One card `u1` with these values. */
const mountCard = (
  columns: readonly Column[],
  values: Readonly<Record<string, unknown>>,
  props: Partial<TableProps> = {},
) => {
  mountTable({ columns, rows: [{ id: "u1", values }], ...props });
  return screen.getByTestId("row-u1");
};

const rowOf = (id: string) => screen.getByTestId(`row-${id}`);
const metaOf = (id: string) => screen.getByTestId(`card-meta-${id}`);
const titleOf = (card: HTMLElement) => {
  const title = card.querySelector(".font-semibold");
  if (title === null) throw new Error("expected a card title");
  return title;
};
const actionOf = (id: string, label: string, extra: Partial<RowAction> = {}): RowAction => ({
  id,
  label,
  onTrigger: () => {},
  ...extra,
});

describe("card with a phone number", () => {
  const phone = col("phone", { type: "text", renderer: { format: "phone" } });
  const columns = [
    col("company", {
      type: "text",
      cardTitle: true,
      hint: { detailField: "city", emptyLabel: "", reasonLabel: "" },
    }),
    col("contact", { type: "text" }),
    phone,
    col("step", { narrowInline: true }),
  ];
  const values = {
    company: "Acme",
    city: "Berlin",
    contact: "Jo Doe",
    phone: "+49 30 1234",
    step: "Send offer",
  };

  test("reads details and number as one line beside a call button outside the opener", async () => {
    const onRowClick = mock();
    mountTable({ columns, rows: [{ id: "u1", values }], onRowClick });
    screen.getByText("Berlin, Jo Doe, +49 30 1234");
    const call = screen.getByRole("link", { name: "Phone: +49 30 1234" });
    expect(call.getAttribute("href")).toBe("tel:+49301234");
    expect(call.closest("button")).toBeNull();
    // happy-dom would follow the tel: URL and leave the test page.
    call.addEventListener("click", (event) => event.preventDefault());
    await click(call);
    expect(onRowClick).not.toHaveBeenCalled();
    expect(metaOf("u1").textContent).toBe("Send offer");
  });

  test("an erased value stays out of the contact line", () => {
    const erased = { ...values, contact: PII_ERASED_SENTINEL };
    mountTable({ columns, rows: [{ id: "u1", values: erased }] });
    screen.getByText("Berlin, +49 30 1234");
    expect(metaOf("u1").textContent).not.toContain(PII_ERASED_SENTINEL);
  });

  test("without a number the card keeps its lines", () => {
    mountTable({ columns, rows: [{ id: "u1", values: { ...values, phone: "" } }] });
    expect(screen.queryByText(/Berlin, Jo Doe/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Phone/ })).toBeNull();
  });
});

describe("card or table", () => {
  test("from 768px on it is a table, without cards and sort select", () => {
    setViewportWidth(DESKTOP);
    mountTable({ onSortChange: () => {} });
    expect(screen.getByTestId("t").tagName).toBe("TABLE");
    expect(screen.queryByTestId("t-cards")).toBeNull();
    expect(screen.queryByTestId("t-sort")).toBeNull();
  });

  test("below it is one list item per record with title and every value", () => {
    mountTable();
    expect(document.querySelector("table")).toBeNull();
    // The bare testId stays resolvable around -cards.
    const cards = within(screen.getByTestId("t")).getByTestId("t-cards");
    const card = within(cards).getByTestId("row-u1");
    expect(card.tagName).toBe("LI");
    expect(titleOf(card).textContent).toBe("Anna");
    expect(cellOf("u1", "email").textContent).toBe("anna@haendler.de");
    expect(cellOf("u1", "role").textContent).toBe("Admin");
  });

  test("an empty list shows its empty state, no card container", () => {
    mountTable({ rows: [] });
    screen.getByTestId("t-empty");
    expect(screen.queryByTestId("t-cards")).toBeNull();
  });

  test("hideOnNarrow keeps a column out of the cards but in the table", () => {
    const columns = [name, col("email"), col("role", { hideOnNarrow: true })];
    const { unmount } = mountTable({ columns });
    cellOf("u1", "email");
    expect(screen.queryByTestId("cell-u1-role")).toBeNull();
    unmount();
    setViewportWidth(DESKTOP);
    mountTable({ columns });
    cellOf("u1", "role");
  });
});

describe("tone stripe", () => {
  test("rowTone draws it, an untoned card in a toned list gets a grey one", () => {
    const late = { id: "a1", values: { name: "A1", role: "late" } };
    const ok = { id: "a2", values: { name: "A2", role: "ok" } };
    mountTable({
      rows: [late, ok],
      rowTone: (row) => (row.values["role"] === "late" ? "bad" : undefined),
    });
    expect(rowOf("a1").getAttribute("data-tone")).toBe("bad");
    expect(rowOf("a1").className).toContain("before:bg-status-bad");
    expect(rowOf("a1").className).toContain("pl-5");
    expect(rowOf("a2").getAttribute("data-tone")).toBeNull();
    expect(rowOf("a2").className).toContain("before:bg-border-strong");
    expect(rowOf("a2").className).toContain("pl-5");
  });

  test("a list without rowTone draws none", () => {
    mountTable();
    expect(rowOf("u1").className).not.toContain("before:");
    expect(rowOf("u1").className).not.toContain("pl-5");
  });
});

describe("what stands where in a card", () => {
  test("a highlighted column becomes the title", () => {
    const card = mountCard([name, col("role", { highlighted: true })], ANNA);
    expect(titleOf(card).textContent).toBe("Admin");
  });

  test("a select value is a badge next to the title, the other values stay below", () => {
    const columns = [name, col("status", { type: "select" }), col("city")];
    mountCard(columns, { name: "Anna", status: "active", city: "Köln" });
    const badge = cellOf("u1", "status");
    const titleRow = cellOf("u1", "name").parentElement;
    expect(badge.className).toContain("shrink-0");
    expect(badge.parentElement).toBe(titleRow);
    expect(titleRow?.className).toContain("items-start");
    expect(titleRow?.contains(cellOf("u1", "city"))).toBe(false);
  });

  test("every value has its own line and none is cut off", () => {
    const values = { name: "Anna", from: "4. Okt. 2026", to: "5. Okt.", city: "Köln" };
    mountCard([name, col("from"), col("to"), col("city")], values);
    const meta = metaOf("u1");
    expect(meta.className).toContain("flex-col");
    expect(Array.from(meta.children).map((line) => line.lastElementChild)).toEqual([
      cellOf("u1", "from"),
      cellOf("u1", "to"),
      cellOf("u1", "city"),
    ]);
    expect(
      Array.from(meta.children).map((line) => line.lastElementChild?.textContent),
    ).toStrictEqual(["4. Okt. 2026", "5. Okt.", "Köln"]);
    expect(meta.className).not.toContain("overflow-hidden");
    expect(meta.parentElement?.className).not.toContain("overflow-hidden");
    expect(document.querySelector("[class*='max-h-']")).toBeNull();
  });

  test("a long value truncates only itself", () => {
    const note = "A very long description ".repeat(10).trim();
    const columns = [name, col("note", { ellipsis: true }), col("city")];
    mountCard(columns, { name: "Anna", note, city: "Köln" });
    const cell = cellOf("u1", "note");
    expect(cell.className).toContain("truncate");
    expect(cell.textContent).toBe(note);
    expect(cell.parentElement?.className).toContain("max-w-full");
    expect(cellOf("u1", "city").textContent).toBe("Köln");
    expect(cellOf("u1", "city").parentElement?.className).not.toContain("truncate");
    expect(metaOf("u1").className).not.toContain("truncate");
  });

  test("an image leads the card, the first text column stays the title", () => {
    const photo = col("photo", { type: "file", fileDisplay: { kind: "image" } });
    const fileId = "11111111-2222-4333-8444-555555555555";
    const card = mountCard([photo, name, col("role")], { ...ANNA, photo: fileId });
    const image = within(card).getByTestId("card-image-u1").querySelector("img");
    expect(image?.className).toContain("size-14");
    expect(titleOf(card).textContent).toBe("Anna");
    expect(screen.queryByTestId("cell-u1-photo")).toBeNull();
    expect(cellOf("u1", "role").textContent).toBe("Admin");
  });

  test("a due column stands on the card with its label", () => {
    mountCard([name, col("dueOn", { display: "due" })], { name: "Anna", dueOn: "2000-01-03" });
    expect(cellOf("u1", "dueOn").textContent).not.toBe("");
  });

  const hint = { emptyLabel: "", reasonLabel: "Why?", detailField: "due" };

  test("a hint sentence leads the card with its detail, an empty one leaves no line", () => {
    const values = { ...ANNA, next: "Send reminder", due: "by Friday" };
    const rows = [
      { id: "u1", values },
      { id: "u2", values: { ...ANNA, next: "" } },
    ];
    mountTable({ columns: [name, col("next", { hint }), col("role")], rows });
    const lead = cellOf("u1", "next");
    expect(lead.textContent).toContain("Send reminder");
    expect(lead.textContent).toContain("by Friday");
    expect(precedes(lead, titleOf(rowOf("u1")))).toBe(true);
    expect(screen.queryByTestId("cell-u2-next")).toBeNull();
  });
});

describe("boolean values", () => {
  const boolean = { format: "boolean" } as const;

  test("a true value shows its label, false and blank values take no line", () => {
    const rows = [
      { id: "a", values: { name: "A", plan: "FY26", baseline: true, note: "  " } },
      { id: "b", values: { name: "B", plan: "FY26", baseline: false, note: "" } },
    ];
    const baseline = col("baseline", { type: "boolean" });
    mountTable({ columns: [name, col("plan"), baseline, col("note")], rows });
    expect(cellOf("a", "baseline").textContent).toBe("Baseline");
    expect(screen.queryByTestId("cell-a-note")).toBeNull();
    expect(metaOf("a").children).toHaveLength(2);
    expect(screen.queryByTestId("cell-b-baseline")).toBeNull();
    expect(metaOf("b").children).toHaveLength(1);
  });

  test.each<[string, Partial<Column>, boolean, string | undefined]>([
    ["a text column with format boolean, true", { renderer: boolean }, true, "Current"],
    ["a text column with format boolean, false", { renderer: boolean }, false, undefined],
    [
      "an own trueLabel",
      { type: "boolean", renderer: { ...boolean, trueLabel: "Active", falseLabel: "Off" } },
      true,
      "Active",
    ],
  ])("%s", (_name, extra, current, shown) => {
    mountCard([name, col("current", extra)], { name: "A", current });
    expect(screen.queryByTestId("cell-u1-current")?.textContent).toBe(shown);
  });

  test.each([PHONE, DESKTOP])("false in another format still renders at %ipx", (width) => {
    setViewportWidth(width);
    const renderer = { format: "enumOption", keyPrefix: "x:option:" } as const;
    mountCard([name, col("flag", { type: "boolean", renderer })], { name: "A", flag: false });
    expect(cellOf("u1", "flag").textContent).toBe("false");
  });
});

describe("tooltip of a value", () => {
  const columns = [name, col("note")];

  /** happy-dom measures nothing, so the test says whether the text fits; then the pointer enters. */
  function hover(note: HTMLElement, clientWidth: number) {
    Object.defineProperty(note, "scrollWidth", { configurable: true, value: 200 });
    Object.defineProperty(note, "clientWidth", { configurable: true, value: clientWidth });
    fireEvent.pointerEnter(note);
    return note.getAttribute("title");
  }

  test("a cut-off value shows its full text, also after it changed", () => {
    const { rerender } = mountTable({
      columns,
      rows: [{ id: "u1", values: { name: "Anna", note: "Offen" } }],
    });
    const note = cellOf("u1", "note");
    expect(note.getAttribute("title")).toBeNull();
    expect(hover(note, 100)).toBe("Offen");
    const changed = [{ id: "u1", values: { name: "Anna", note: "Erledigt" } }];
    rerender(<DataTable columns={columns} rows={changed} testId="t" />);
    expect(cellOf("u1", "note")).toBe(note);
    expect(hover(note, 100)).toBe("Erledigt");
  });

  test("a value that fits has none", () => {
    mountCard(columns, { name: "Anna", note: "Short" });
    expect(hover(cellOf("u1", "note"), 200)).toBe("");
  });
});

describe("opening a record", () => {
  test("the whole card opens it, also via Enter", async () => {
    const onRowClick = mock();
    mountTable({ onRowClick });
    await click(rowOf("u1"));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(within(rowOf("u1")).getByRole("button"), { key: "Enter" });
    expect(onRowClick).toHaveBeenCalledTimes(2);
  });

  const rows = ["r1", "r2"].map((id) => ({ id, values: { id, name: id } }));
  const open = actionOf("open", "Open", { rowClick: true, isVisible: (row) => row.id === "r1" });

  test("a card whose rowClick action is hidden is no button, neither card has a chevron", async () => {
    const onRowClick = mock();
    mountTable({ columns: [name], rows, onRowClick, rowActions: [open] });
    const hidden = rowOf("r2");
    expect(within(hidden).queryByRole("button")).toBeNull();
    expect(hidden.querySelector("svg")).toBeNull();
    await click(hidden);
    fireEvent.keyDown(hidden, { key: "Enter" });
    expect(onRowClick).not.toHaveBeenCalled();
    expect(rowOf("r1").querySelector("svg")).toBeNull();
    await click(within(rowOf("r1")).getByRole("button"));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick.mock.lastCall?.[0]).toMatchObject({ id: "r1" });
  });

  test("in the table only the first cell of the visible row is a button", async () => {
    setViewportWidth(DESKTOP);
    const onRowClick = mock();
    mountTable({ columns: [name], rows, onRowClick, rowActions: [open] });
    expect(within(cellOf("r2", "name")).queryByRole("button")).toBeNull();
    await click(within(cellOf("r1", "name")).getByRole("button"));
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });
});

describe("row actions", () => {
  const edit = actionOf("edit", "Edit", { rowClick: true });

  test.each([
    ["the rowClick action alone needs no menu", [edit], 1],
    ["an action beyond it keeps the menu", [edit, actionOf("wizard", "Wizard")], 2],
  ])("%s", (_name, rowActions, buttons) => {
    mountTable({ onRowClick: () => {}, rowActions });
    expect(within(rowOf("u1")).getAllByRole("button")).toHaveLength(buttons);
  });

  test("an action works from the card", async () => {
    const onTrigger = mock();
    mountTable({ rowActions: [actionOf("edit", "Edit", { onTrigger })] });
    await click(screen.getByTestId("row-u1-action-edit"));
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  describe('display "responsive"', () => {
    const mountPosted = (extra: Partial<RowAction>) => {
      const responsive = { display: "responsive", ...extra } as const;
      mountTable({ rowActions: [actionOf("post", "Mark as posted", responsive)] });
      return screen.getByTestId("row-u1-action-post");
    };

    test("in the table a labelled button with its icon", () => {
      setViewportWidth(DESKTOP);
      const button = mountPosted({ icon: "check" });
      expect(button.textContent).toBe("Mark as posted");
      expect(button.querySelector("svg")).not.toBeNull();
      expect(button.getAttribute("aria-label")).toBeNull();
    });

    test("in the card only the icon, the label stays the accessible name", async () => {
      const onTrigger = mock();
      const button = mountPosted({ icon: "check", onTrigger });
      expect(screen.getByRole("button", { name: "Mark as posted" })).toBe(button);
      expect(button.textContent).toBe("");
      expect(button.querySelector("svg")).not.toBeNull();
      await click(button);
      expect(onTrigger).toHaveBeenCalledTimes(1);
    });

    test("in the card without an icon the label stays", () => {
      expect(mountPosted({}).textContent).toBe("Mark as posted");
    });
  });
});

describe("sort select", () => {
  const sortSelect = () => screen.getByTestId<HTMLSelectElement>("t-sort");
  const pager = { page: 1, limit: 50, total: 60, onPageChange: () => {} };

  test("lists the sortable columns in both directions and reports the picked one", () => {
    const onSortChange = mock();
    mountTable({ onSortChange, pager });
    const labels = Array.from(sortSelect().options).map((option) => option.textContent);
    expect(labels).toEqual(["Unsorted", "Name ↑", "Name ↓", "Role ↑", "Role ↓"]);
    fireEvent.change(sortSelect(), { target: { value: "role:desc" } });
    expect(onSortChange).toHaveBeenCalledWith({ field: "role", dir: "desc" });
  });

  test("a sort on a column that is not sortable still shows instead of Unsorted", () => {
    mountTable({ sort: { field: "email", dir: "asc" }, onSortChange: () => {}, pager });
    expect(sortSelect().value).toBe("email:asc");
    expect(sortSelect().selectedOptions[0]?.textContent).toBe("Email ↑");
  });

  test.each<[string, Partial<TableProps>]>([
    ["without onSortChange", {}],
    ["without a sortable column", { columns: [name], onSortChange: () => {} }],
  ])("there is none %s", (_name, props) => {
    mountTable(props);
    expect(screen.queryByTestId("t-sort")).toBeNull();
  });
});

describe("link columns", () => {
  const ownerPress = mock();
  const owner = col("owner", { linkFor: () => ({ href: "/owners/o1", onPress: ownerPress }) });

  test("with a row opener the link sits below it and opens its own target", () => {
    ownerPress.mockClear();
    const onRowClick = mock();
    const card = mountCard([name, owner], { name: "Anna", owner: "Beta GmbH" }, { onRowClick });
    const link = within(cellOf("u1", "owner")).getByText("Beta GmbH");
    expect(link.tagName).toBe("A");
    expect(link.closest("button")).toBeNull();
    expect(screen.getByTestId("card-links-u1").contains(link)).toBe(true);
    fireEvent.click(link);
    expect(ownerPress).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByText("Anna"));
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });

  test("a lead link moves into the links row, a link without a value stays out of it", () => {
    const next = col("next", {
      hint: { emptyLabel: "", reasonLabel: "Why?" },
      linkFor: () => ({ href: "/next/n1", onPress: () => {} }),
    });
    const rows = [
      { id: "u1", values: { name: "Anna", next: "Call back", owner: "Beta GmbH" } },
      { id: "u2", values: { name: "Bert", next: "Call back", owner: "" } },
    ];
    mountTable({ columns: [name, next, owner], rows, onRowClick: () => {} });
    const links = screen.getByTestId("card-links-u1");
    // getByTestId fails on a second one, so the sentence has left the body.
    expect(links.contains(cellOf("u1", "next"))).toBe(true);
    expect(links.contains(cellOf("u1", "owner"))).toBe(true);
    const opener = within(rowOf("u1")).getByRole("button");
    expect(within(opener).queryByText("Call back")).toBeNull();
    screen.getByTestId("card-links-u2");
    expect(screen.queryByTestId("cell-u2-owner")).toBeNull();
  });

  test("without a row opener the link stays in the body", () => {
    const card = mountCard([name, owner], { name: "Anna", owner: "Beta GmbH" });
    expect(screen.queryByTestId("card-links-u1")).toBeNull();
    expect(within(card).getByText("Beta GmbH").tagName).toBe("A");
  });
});
