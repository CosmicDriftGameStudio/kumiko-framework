// How a list looks once it stands on a screen: alignment and empty cells, hint sentences, phone
// cards, pager and footers, sort line, and the defaults of a list screen without a table block.

import { describe, expect, mock, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactElement } from "react";
import { LockedHeaderScope } from "../../app/locked-screen-header.tsx";
import { enrichReferenceColumns } from "../../components/render-list-reference-columns.ts";
import { EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import { type DataTableRowAction, RenderList } from "../../index.ts";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { HintCell } from "../primitives/data-table/hint-cell.tsx";
import { sortSummaryText } from "../primitives/data-table/sort-options-select.tsx";
import type { DataTableModel } from "../primitives/data-table/use-data-table-state.ts";
import { classesOf } from "./_primitives-helpers.tsx";
import {
  absent,
  byId,
  col,
  mountTable,
  PHONE,
  rowsOf,
  type TableProps,
  WIDE,
} from "./_table-stage.tsx";
import {
  click,
  fireEvent,
  mountScreen,
  render,
  renderWithSidebar,
  restoreViewportWidthAfterEach,
  screen,
  taskEntity,
  within,
} from "./test-utils.tsx";

restoreViewportWidthAfterEach();

describe("projectionList cells", () => {
  async function mountList(
    columns: ProjectionListScreenDefinition["columns"],
    row: Readonly<Record<string, unknown>>,
  ) {
    mountScreen(
      { id: "orders", type: "projectionList", query: "app:query:orders", columns },
      { data: { rows: [{ id: "r1", name: "A", ...row }, { id: "r2" }], nextCursor: null } },
    );
    await screen.findByTestId("row-r1");
  }

  test("money and number are right-aligned in header and cells, text stays left", async () => {
    await mountList(
      [
        { field: "name", label: "Name" },
        { field: "total", label: "Total", valueType: "money" },
        { field: "qty", label: "Qty", valueType: "number" },
      ],
      { total: { amount: 1250, currency: "EUR" }, qty: 3 },
    );
    const right = ["name", "total", "qty"].filter(
      (field) =>
        classesOf(`column-${field}`).includes("text-right") &&
        classesOf(`cell-r1-${field}`).includes("text-right"),
    );
    expect(right).toEqual(["total", "qty"]);
    expect(classesOf("column-name")).not.toContain("text-right");
    expect(classesOf("cell-r1-name")).not.toContain("text-right");
    expect(byId("cell-r1-total").textContent).toContain("12.50");
  });

  test.each<[string, { emptyPlaceholder?: string | false }, string]>([
    ["blank by default", {}, ""],
    ["the configured text", { emptyPlaceholder: EMPTY_VALUE_PLACEHOLDER }, EMPTY_VALUE_PLACEHOLDER],
    ["blank with false", { emptyPlaceholder: false }, ""],
  ])("an empty cell is %s", async (_name, options, expected) => {
    await mountList([{ field: "name" }, { field: "note", ...options }], { note: null });
    expect(byId("cell-r1-note").textContent).toBe(expected);
    expect(byId("cell-r1-name").textContent).toBe("A");
  });

  test("without a table block a hidden column stays out and rows navigate by keyboard", async () => {
    await mountList([{ field: "name" }, { field: "intent", hidden: true }], { intent: "buy" });
    expect(absent("cell-r1-intent")).toBe(true);
    expect(screen.queryByText("buy")).toBeNull();
    expect(absent("list-view-menu")).toBe(true);
    const rows = [...document.querySelectorAll("[data-keyboard-row]")];
    expect(rows.map((row) => row.getAttribute("tabindex"))).toEqual(["0", "-1"]);
  });
});

describe("table cells", () => {
  const owner = { ...col("owner"), type: "reference", refEntity: "user" } as const;

  test.each<[string, { emptyPlaceholder?: string | false }, string]>([
    ["blank by default", {}, ""],
    ["blank with false", { emptyPlaceholder: false }, ""],
    ["the muted text", { emptyPlaceholder: EMPTY_VALUE_PLACEHOLDER }, EMPTY_VALUE_PLACEHOLDER],
  ])("an empty reference is %s, for null, '' and []", (_name, options, expected) => {
    const columns = enrichReferenceColumns({
      columns: [{ ...owner, ...options }],
      referenceColumns: [
        { field: "owner", refEntity: "user", refFeature: "orders", labelField: "id" },
      ],
      referenceLookups: {},
      resolveReferenceLink: () => undefined,
      featureName: "orders",
      translate: (key) => key,
    });
    mountTable({ columns, rows: rowsOf({ owner: null }, { owner: "" }, { owner: [] }) });
    const cells = ["r1", "r2", "r3"].map((row) => byId(`cell-${row}-owner`));
    expect(cells.map((cell) => cell.textContent)).toEqual([expected, expected, expected]);
    const muted = cells.filter((cell) =>
      cell.querySelector("[data-empty-cell]")?.className.includes("text-muted-foreground"),
    );
    expect(muted).toHaveLength(expected === "" ? 0 : 3);
  });

  test("a select is toned only by a declared option tone, not by an inherited Object key", () => {
    const status = col("status", {
      type: "select",
      optionLabels: { ended: "Ended", parked: "Parked", constructor: "Constructor" },
      optionTones: { ended: "bad" },
    });
    const rows = rowsOf({ status: "ended" }, { status: "parked" }, { status: "constructor" });
    mountTable({ columns: [status], rows });
    const dots = ["r1", "r2", "r3"].map(
      (row) => byId(`cell-${row}-status`).querySelector("[data-status-dot]") !== null,
    );
    expect(dots).toEqual([true, false, false]);
    expect(byId("cell-r1-status").innerHTML).toContain("text-status-bad");
    expect(byId("cell-r3-status").textContent).toContain("Constructor");
  });

  test("a concealed value is muted with a lock icon, other cells stay plain", () => {
    mountTable({
      columns: [col("name"), col("iban", { concealed: true })],
      rows: rowsOf({ name: "Alpha", iban: "DE** **** 1234" }),
    });
    const marker = byId("cell-r1-iban").querySelector("[data-concealed]");
    expect(classesOf("cell-r1-iban")).toContain("text-muted-foreground");
    expect(marker?.textContent).toContain("DE** **** 1234");
    expect(marker?.querySelector("svg")).not.toBeNull();
    expect(byId("cell-r1-name").querySelector("[data-concealed]")).toBeNull();
  });

  test("an image that fails to load becomes the placeholder", () => {
    mountTable({
      columns: [col("preview", { fileDisplay: { kind: "image" } })],
      rows: rowsOf({ preview: "https://example.test/missing.jpg" }),
    });
    const image = document.querySelector("tbody img");
    if (image === null) throw new Error("expected an image");
    fireEvent.error(image);
    expect(document.querySelector("tbody img")).toBeNull();
    expect(document.querySelector("tbody svg")).not.toBeNull();
  });

  test("the sort icon is full on the sorted column and dimmed on idle ones", () => {
    const columns = [col("name", { sortable: true }), col("city", { sortable: true })];
    mountTable({ columns, sort: { field: "city", dir: "desc" }, onSortChange: mock() });
    const icon = (field: string) => byId(`column-${field}`).querySelector("[data-sort-icon]");
    const dimming = (field: string) =>
      [...(icon(field)?.classList ?? [])].filter((name) => name.startsWith("opacity-"));
    expect(icon("city")?.getAttribute("data-sort-icon")).toBe("active");
    expect(icon("name")?.getAttribute("data-sort-icon")).toBe("idle");
    expect(dimming("city")).toEqual([]);
    expect(dimming("name")).toEqual(["opacity-0"]);
  });
});

describe("hint sentence", () => {
  const hint = { emptyLabel: "Nothing open", reasonLabel: "Why?", toneField: "tone" };
  const mountHint = (width: number, tone: string, extra: { plainSentence?: true } = {}) =>
    mountTable(
      {
        columns: [col("next", { hint: { ...hint, ...extra } })],
        rows: rowsOf({ next: "Completed", tone }),
      },
      width,
    );
  const sentence = () => screen.getByText("Completed");

  test("neutral is muted and not bold, like the empty label", () => {
    mountHint(WIDE, "neutral");
    expect(sentence().className).toContain("text-muted-foreground");
    expect(sentence().className).toContain("font-normal");
    expect(sentence().className).not.toContain("font-semibold");
  });

  test("a tone keeps it bold in the tone colour", () => {
    mountHint(WIDE, "bad");
    expect(sentence().className).toContain("text-status-bad");
    expect(sentence().className).toContain("font-semibold");
  });

  test("plainSentence opts out of the dimming", () => {
    mountHint(WIDE, "neutral", { plainSentence: true });
    expect(sentence().className).not.toContain("text-muted-foreground");
  });

  test("the phone card dims it too and draws no tone stripe", () => {
    mountHint(PHONE, "neutral");
    expect(sentence().className).toContain("text-muted-foreground");
    expect(document.body.innerHTML).not.toContain("before:w-1");
  });

  test.each([
    ["neutral", ["font-normal", "text-muted-foreground"]],
    ["warn", ["font-semibold"]],
  ])("a clickable %s sentence is a button with %p", (tone, classes) => {
    render(<HintCell value="Completed" row={{ tone }} hint={hint} onOpen={() => {}} />);
    expect(sentence().tagName).toBe("BUTTON");
    const weight = /^(font-(normal|semibold)|text-muted-foreground)$/;
    expect([...sentence().classList].filter((name) => weight.test(name)).toSorted()).toEqual(
      classes,
    );
  });

  const LONG = "Send the reminder letter today";
  test.each([
    ["the card shows the short sentence", PHONE, "Remind", "Remind"],
    ["the table keeps the column value", WIDE, "Remind", LONG],
    ["an empty short sentence falls back on the card", PHONE, "", LONG],
  ])("narrowField: %s", (_name, width, nextShort, expected) => {
    const next = col("next", {
      hint: { emptyLabel: "Nothing open", reasonLabel: "Why?", narrowField: "nextShort" },
    });
    mountTable({ columns: [next], rows: rowsOf({ next: LONG, nextShort }) }, width);
    const shown = screen.getAllByText(/^(Remind|Send the reminder letter today)$/);
    expect(shown.map((element) => element.textContent)).toEqual([expected]);
  });
});

describe("phone cards", () => {
  test("consecutive narrowInline columns share one line, other columns keep their own", () => {
    mountTable(
      {
        columns: [
          col("name", { highlighted: true }),
          col("unit"),
          col("rent", { narrowInline: true }),
          col("since", { narrowInline: true }),
        ],
        rows: rowsOf({ name: "Anna", unit: "WE-03", rent: "890 cold", since: "since 2023" }),
      },
      PHONE,
    );
    const line = byId("card-vals-r1-rent");
    const inLine = within(line).getAllByTestId(/^cell-/);
    expect(inLine).toEqual([byId("cell-r1-rent"), byId("cell-r1-since")]);
    expect(line.className).toContain("flex-wrap");
    expect(line.className).toContain("gap-x-3");
    expect(line.className).not.toContain("h-5");
    expect(byId("cell-r1-rent").className).toContain("max-w-full");
    expect(line.textContent).not.toContain("·");
  });

  test("without narrowInline no shared line exists", () => {
    mountTable({}, PHONE);
    expect(screen.queryAllByTestId(/^card-vals-/)).toEqual([]);
  });

  test.each([
    ["by default", {}, false],
    ["with plainPhoneCards", { plainPhoneCards: true }, true],
  ])("the sort line %s", (_name, props, isGone) => {
    const columns = [col("name", { sortable: true })];
    const pager = { page: 1, limit: 50, total: 60, onPageChange: () => {} };
    mountTable({ columns, sort: null, onSortChange: mock(), pager, ...props }, PHONE);
    expect(absent("t-sort")).toBe(isGone);
  });

  test.each([
    ["one page of ten", 10, true],
    ["one page of eleven", 11, false],
  ])("a short list drops the sort line: %s", (_name, total, isGone) => {
    const columns = [col("name", { sortable: true })];
    const pager = { page: 1, limit: 50, total, onPageChange: () => {} };
    mountTable({ columns, sort: null, onSortChange: mock(), pager }, PHONE);
    expect(absent("t-sort")).toBe(isGone);
  });

  const askAi: DataTableRowAction = {
    id: "ai",
    label: "Ask AI",
    display: "responsive",
    icon: "sparkles",
    onTrigger: mock(),
  };
  const pay = { id: "pay", label: "Pay", display: "button", onTrigger: mock() } as const;

  test.each<[string, DataTableRowAction, string, boolean]>([
    ["without an AI action the link stays left", pay, "Pay", false],
    ["beside an AI action it moves right", askAi, "Ask AI", true],
  ])("footer link: %s", (_name, action, label, movesRight) => {
    const linkFor = () => ({ href: "/o", onPress: () => {} });
    const columns = [col("name"), col("owner", { linkFor })];
    const rows = rowsOf({ name: "Anna", owner: "Beta GmbH" });
    mountTable({ columns, rows, onRowClick: mock(), rowActions: [action] }, PHONE);
    const link = byId("card-links-r1").parentElement;
    expect(link?.className.includes("ml-auto")).toBe(movesRight);
    expect(link?.parentElement?.firstElementChild === link).toBe(!movesRight);
    expect(within(byId("row-r1-card-buttons")).getByText(label).textContent).toBe(label);
  });
});

describe("empty list", () => {
  test.each<[string, Partial<TableProps>, number]>([
    ["in a card frame", { frame: "card" }, WIDE],
    ["in a card frame below sm", { frame: "card" }, PHONE],
    ["without a frame", {}, WIDE],
  ])("%s draws no header row and no frame around its dashed empty state", (_name, props, width) => {
    mountTable({ rows: [], ...props }, width);
    expect(document.querySelector("th")).toBeNull();
    expect(byId("t-empty").className).toContain("border-dashed");
    expect(byId("t-empty").className).toContain("border-border-strong");
    expect(byId("t-empty").closest("[data-testid='t-frame']")).toBeNull();
  });
});

describe("list footer", () => {
  const pager = { page: 1, limit: 10, total: 26, onPageChange: () => {} };

  test("the pager shows the range without noun and an outlined page-size select", () => {
    const onPageSizeChange = mock();
    const sizes = { pageSizeOptions: [10, 25, 50], onPageSizeChange };
    mountTable({ itemNoun: () => "contracts", pager: { ...pager, ...sizes } });
    expect(byId("t-pager-status").textContent).toBe("1–10 of 26");
    expect(byId("t-pager-page-label").textContent).toBe("Page 1 of 3");
    const select = byId("t-pager-page-size");
    expect(within(select).getAllByRole("option")).toHaveLength(3);
    expect(select.className).toContain("appearance-none");
    expect(select.parentElement?.querySelector("svg")).not.toBeNull();
    fireEvent.change(select, { target: { value: "50" } });
    expect(onPageSizeChange).toHaveBeenCalledWith(50);
  });

  test("one page of at most ten rows has no footer", () => {
    mountTable({ pager: { ...pager, limit: 200, total: 10 } });
    expect(screen.queryByTestId("t-pager")).toBeNull();
  });

  test("a list that fits the smallest page size shows its range only", () => {
    const sizes = { pageSizeOptions: [20, 25, 200], onPageSizeChange: () => {} };
    mountTable({ pager: { ...pager, ...sizes, limit: 200, total: 15 } });
    expect(byId("t-pager-status").textContent).toBe("1–15 of 15");
    expect(screen.queryByTestId("t-pager-next")).toBeNull();
    expect(screen.queryByTestId("t-pager-page-size")).toBeNull();
  });

  test("a last page that is not full ends its range at the total", () => {
    mountTable({ pager: { ...pager, limit: 25, total: 19 } });
    expect(byId("t-pager-status").textContent).toBe("1–19 of 19");
  });

  test("under phone cards the pager is plain text on the page, without bar or border", () => {
    mountTable({ frame: "card", scrollBody: true, pager }, PHONE);
    expect(byId("t-pager-status").textContent).toBe("1–10 of 26");
    expect(byId("t-pager").className).not.toContain("border-t");
    expect(byId("t-pager").className).not.toContain("bg-card");
  });

  test("without pager the count uses the singular noun", () => {
    const itemNoun = (count: number) => (count === 1 ? "position" : "positions");
    mountTable({ rows: rowsOf({ name: "A" }), scrollBody: true, itemNoun });
    expect(byId("t-footer-count").textContent).toBe("1 position");
  });

  test("a footnote is the last thing inside the card frame, under the pager", () => {
    mountTable({ frame: "card", footnote: "1 hit.", pager });
    expect(byId("t-frame").lastElementChild === screen.getByRole("note")).toBe(true);
  });

  test("the sticky actions cell of the totals row keeps the footer background", () => {
    mountTable({
      columns: [col("rent", { type: "number" })],
      rows: rowsOf({ rent: 10 }),
      rowActions: [{ id: "pay", label: "Pay", display: "button", onTrigger: mock() }],
      totals: { measures: [{ field: "rent", kind: "count", value: 1 }] },
    });
    const sticky = [...document.querySelectorAll("tfoot td, tfoot th")].filter((cell) =>
      cell.classList.contains("md:sticky"),
    );
    expect(sticky.map((cell) => cell.classList.contains("md:bg-muted"))).toEqual([true]);
  });

  // A stand-in list is what a locked screen shows behind its lock.
  test.each<[string, (list: ReactElement) => ReactElement, boolean]>([
    ["a regular list shows the pager", (list) => list, true],
    [
      "a stand-in list shows neither pager nor count",
      (list) => <LockedHeaderScope standInScreenId="tasks:screen:other">{list}</LockedHeaderScope>,
      false,
    ],
  ])("%s", (_name, frame, hasPager) => {
    const list = (
      <RenderList
        screen={{
          id: "tasks:screen:task-list",
          type: "entityList",
          entity: "task",
          columns: ["title"],
        }}
        entity={taskEntity}
        rows={[{ id: "1", title: "Foo" }]}
        featureName="tasks"
        pager={pager}
        translate={(key) => key}
      />
    );
    renderWithSidebar(<PageHeaderSlotProvider>{frame(list)}</PageHeaderSlotProvider>);
    expect(screen.getByText("Foo").textContent).toBe("Foo");
    expect(screen.queryAllByTestId(/pager-status$/)).toHaveLength(hasPager ? 1 : 0);
    expect(screen.queryAllByTestId(/(count-footer|footer-count)$/)).toEqual([]);
  });
});

describe("sort summary", () => {
  test("on phone cards it is a muted small line", () => {
    const sort = { field: "name", dir: "desc" } as const;
    const sortOptions = [{ ...sort, label: "Urgency" }];
    const pager = { page: 1, limit: 10, total: 26, onPageChange: () => {} };
    const props = { frame: "card", sortOptions, sort, onSortChange: () => {}, pager } as const;
    mountTable({ ...props, itemNoun: () => "contracts" }, PHONE);
    expect(byId("t-sort-label").textContent).toBe("Sorted by Urgency ↓");
    expect(byId("t-sort-label").parentElement?.className).toContain("text-xs");
  });

  const tableTranslate = (key: string, vars?: Readonly<Record<string, unknown>>) =>
    key === "kumiko.list.sort.summary"
      ? `By ${vars?.["sort"]} ${vars?.["direction"]} · ${vars?.["count"]} ${vars?.["noun"]}`
      : key;

  // The app locale formats the count, the browser locale only without one.
  test.each<[number, string | undefined, string]>([
    [1, undefined, "1 contract"],
    [1234, undefined, `${(1234).toLocaleString()} contracts`],
    [1234, "de-DE", "1.234 contracts"],
    [1234, "en-US", "1,234 contracts"],
  ])("%p in %p reads the whole sentence from one key: %s", (total, tableLocale, counted) => {
    const model = {
      sortOptions: [{ field: "term", dir: "desc", label: "Urgency" }],
      sort: { field: "term", dir: "desc" },
      rows: [],
      pager: { total },
      itemNoun: (count: number) => (count === 1 ? "contract" : "contracts"),
      tableTranslate,
      tableLocale,
    } as unknown as DataTableModel;
    expect(sortSummaryText(model)).toBe(`By Urgency ↓ · ${counted}`);
  });
});

describe("row action confirmTitle", () => {
  test.each<[string, Pick<DataTableRowAction, "confirmTitle">, string]>([
    ["a text", { confirmTitle: "Cancel this subscription?" }, "Cancel this subscription?"],
    [
      "a function of its row",
      { confirmTitle: (row) => `Cancel ${String(row.values["name"])}?` },
      "Cancel Ada?",
    ],
    ["nothing: the action label", {}, "Mark as cancelled"],
  ])("the dialog heading is %s", async (_name, options, heading) => {
    const cancel: DataTableRowAction = {
      id: "cancel",
      label: "Mark as cancelled",
      style: "danger",
      confirm: "This is permanent.",
      onTrigger: mock(),
      ...options,
    };
    mountTable({ rowActions: [cancel] });
    await click(byId("row-r1-action-cancel"));
    const dialog = within(byId("row-r1-action-cancel-dialog"));
    expect(dialog.getAllByRole("heading").map((element) => element.textContent)).toEqual([heading]);
  });
});

test.each([
  ["is left out of the row actions by default", {}, 0],
  ["stays among them with inMenu", { inMenu: true }, 1],
])("a rowClick action of a clickable row %s", (_name, options, shown) => {
  const open = { id: "open", label: "Open", rowClick: true, onTrigger: () => {}, ...options };
  mountTable({ rows: rowsOf({ name: "A" }), onRowClick: () => {}, rowActions: [open] });
  expect(screen.queryAllByTestId(/^row-r1-action(s-menu|-open)$/)).toHaveLength(shown);
});
