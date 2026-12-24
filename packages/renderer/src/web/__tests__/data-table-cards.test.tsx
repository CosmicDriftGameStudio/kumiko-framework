import { describe, expect, mock, test } from "bun:test";
import { LINK_BUTTON_CLASS } from "../primitives/data-table-cell.tsx";
import { classesOf } from "./_primitives-helpers.tsx";
import {
  absent,
  byId,
  type Column,
  col,
  mountTable,
  PHONE,
  rowsOf,
  type TableProps,
  viewOptions,
  WIDE,
} from "./_table-stage.tsx";
import {
  fireEvent,
  precedes,
  restoreViewportWidthAfterEach,
  screen,
  within,
} from "./test-utils.tsx";

restoreViewportWidthAfterEach();

const mountCards = (props: Partial<TableProps>, width = PHONE) => mountTable(props, width);
const partsOf = (testId: string) => [...byId(testId).children].map((part) => part.textContent);
const inline = { narrowInline: true };

describe("DataTable card with a date range above its title", () => {
  const statement = {
    columns: [
      col("property"),
      col("from", { type: "date", cardAbove: true, ...inline }),
      col("to", { type: "date", cardAbove: true, ...inline }),
      col("status", { type: "select" }),
      col("result", { cardLabel: true }),
      col("reportFiles", { type: "files" }),
    ],
    rows: rowsOf({
      from: "2026-07-01",
      to: "2026-09-30",
      property: "Lindenstraße 12",
      status: "payout-created",
      result: "0,00 €",
      reportFiles: [],
    }),
  };

  test("a long status badge wraps below the title instead of truncating it", () => {
    mountCards(statement);
    expect(classesOf("cell-r1-property")).toContain("max-w-full");
    expect(byId("cell-r1-property").parentElement?.className).toContain("flex-wrap");
  });

  test("two unlabeled dates above the title read as a range", () => {
    mountCards(statement);
    expect(partsOf("card-vals-r1-from")).toHaveLength(3);
    expect(partsOf("card-vals-r1-from")[1]).toBe("–");
  });

  test("on a plain card the dash stays flush between the dates", () => {
    mountCards({ ...statement, plainPhoneCards: true }, 390);
    expect(classesOf("card-vals-r1-from")).toContain("gap-x-0");
    expect(partsOf("card-vals-r1-from")[1]).toBe("–");
  });

  test("two unlabeled dates below the title stay separate dates, not a range", () => {
    const columns = [
      col("property"),
      col("createdAt", { type: "timestamp", ...inline }),
      col("dueAt", { type: "timestamp", ...inline }),
    ];
    const createdAt = "2026-07-01T09:00:00Z";
    const rows = rowsOf({ property: "Lindenstraße 12", createdAt, dueAt: "2026-09-30T09:00:00Z" });
    mountCards({ columns, rows });
    expect(partsOf("card-vals-r1-createdAt")).not.toContain("–");
  });

  test("an empty file list takes no meta line", () => {
    mountCards(statement);
    byId("cell-r1-result");
    expect(absent("cell-r1-reportFiles")).toBe(true);
  });

  test("row actions sit beside the title, the meta lines span the full card", () => {
    mountCards({ ...statement, rowActions: [{ id: "edit", label: "Edit", onTrigger: mock() }] });
    const blocks = [...byId("row-r1").children];
    const blockOf = (testId: string) => blocks.findIndex((block) => block.contains(byId(testId)));
    const [title, meta] = [blockOf("cell-r1-property"), blockOf("card-meta-r1")];
    expect(blockOf("row-r1-action-edit")).toBe(title + 1);
    expect([title, title + 1]).not.toContain(meta);
    expect(blocks[meta]?.className).toContain("basis-full");
    expect(blocks[blockOf("card-above-r1")]?.className).toContain("basis-full");
  });
});

describe("DataTable plain card: values on one line", () => {
  const mountOffer = () =>
    mountCards(
      {
        columns: [
          col("vendor"),
          col("amount", { type: "money", ...inline }),
          col("received", { type: "date", ...inline }),
        ],
        rows: rowsOf({
          vendor: "Schmidt Haustechnik",
          amount: { amount: 98000, currency: "EUR" },
          received: "2026-10-29",
        }),
        plainPhoneCards: true,
      },
      390,
    );

  // An app stylesheet may widen the line's column gap; a comma standing as its own item would
  // then float between two gaps.
  test("the comma sticks to the front value instead of standing as its own item", () => {
    mountOffer();
    const [amount, received] = ["cell-r1-amount", "cell-r1-received"].map(
      (testId) => byId(testId).textContent,
    );
    expect(partsOf("card-vals-r1-amount")).toEqual([`${amount},`, received ?? "missing"]);
  });

  // App stylesheets set the line height on the line's direct children; the front value sits one
  // level deeper next to its comma and must follow that item, not fix its own.
  test("the front value takes the line height of its item", () => {
    mountOffer();
    expect(classesOf("cell-r1-amount")).toContain("leading-[inherit]");
    expect(classesOf("cell-r1-amount")).not.toContain("leading-5");
    expect(classesOf("cell-r1-received")).toContain("leading-5");
  });
});

describe("DataTable card columns", () => {
  test("the cardAbove column stands above the title", () => {
    const columns = [col("name"), col("channel", { cardAbove: true }), col("text")];
    mountCards({ columns, rows: rowsOf({ name: "Alpha", channel: "Mail", text: "one" }) });
    expect(byId("card-above-r1").textContent).toContain("Mail");
    expect(precedes(byId("card-above-r1"), screen.getByText("Alpha"))).toBe(true);
    expect(byId("card-meta-r1").textContent).not.toContain("Mail");
  });

  test("an emphasis column above the title stays bold foreground", () => {
    const emphasis = { emphasis: true } as const;
    mountCards({
      columns: [col("name"), col("todo", emphasis), col("via", { cardAbove: true, ...emphasis })],
      rows: rowsOf({ name: "Alpha", todo: "Reply", via: "Mail" }),
    });
    within(byId("card-above-r1")).getByTestId("cell-r1-via");
    expect(classesOf("cell-r1-via")).toContain("font-semibold");
    expect(classesOf("cell-r1-via")).toContain("text-foreground");
  });

  test.each([
    ["is left out of the table", WIDE, false],
    ["shows on the cards", PHONE, true],
  ])("a showOnNarrowOnly column %s", (_name, width, shown) => {
    const columns = [col("name"), col("rent", { showOnNarrowOnly: true })];
    mountCards({ columns, rows: rowsOf({ name: "Alpha", rent: "890 EUR cold" }) }, width);
    expect(screen.queryByText("890 EUR cold") !== null).toBe(shown);
  });

  test("cards drop the reason of a hint and its toggle", () => {
    const hint = {
      emptyLabel: "Nothing open",
      reasonLabel: "Why?",
      reasonField: "why",
      toneField: "tone",
    };
    const columns = [col("next", { type: "text", hint })];
    mountCards({ columns, rows: rowsOf({ next: "Ship it", why: "Paid", tone: "bad" }) });
    screen.getByText("Ship it");
    expect(screen.queryByRole("button", { name: "Why?" })).toBeNull();
    expect(screen.queryByText("Paid")).toBeNull();
  });

  test("the action link is a plain primary link, not an outline button", () => {
    const linkFor = () => ({ href: "/x", onPress: () => {} });
    const columns = [col("name"), col("act", { linkFor, rowActionLink: true })];
    mountCards({ columns, rows: rowsOf({ name: "Alpha", act: "Reply" }) });
    const classes = [...screen.getByRole("link", { name: "Reply" }).classList];
    expect(classes).toContain("text-primary");
    expect(LINK_BUTTON_CLASS.split(" ").every((name) => classes.includes(name))).toBe(false);
  });

  test("hidden columns stay away, the saved column order does not apply", () => {
    const columns = [
      { field: "city", visible: true },
      { field: "age", visible: false },
      { field: "name", visible: true },
    ];
    mountCards({
      columns: [col("name"), col("city"), col("age")],
      rows: rowsOf({ name: "Ada", city: "Wien", age: 36 }),
      view: viewOptions({ columns, onColumnsChange: () => {} }),
    });
    expect(absent("cell-r1-age")).toBe(true);
    expect(classesOf("cell-r1-name")).toContain("font-semibold");
  });
});

describe("DataTable cardLabel columns", () => {
  const OLD_IBAN = "DE02120300000000202051";
  const labelled = (field: string, label: string, extra: Partial<Column> = {}) =>
    col(field, { label, cardLabel: true, ...extra });
  const columns = [
    col("name"),
    labelled("current", "Current value"),
    labelled("next", "New value"),
    labelled("paid", "Paid", { type: "money" }),
    labelled("count", "Debits", { type: "number", ...inline }),
    labelled("by", "Requested by", inline),
    labelled("at", "Requested at", { renderer: { format: "timestamp" }, ...inline }),
  ];
  const rows = rowsOf({
    name: "Owner",
    current: OLD_IBAN,
    next: "DE89",
    paid: { amount: 25496, currency: "EUR" },
    count: 3,
    by: "Lukas",
    at: "2026-11-18T12:46:00Z",
  });
  const lineValueOf = (testId: string) => byId(testId).querySelector("span.inline-block");

  test("each labelled column has its own line starting with the label", () => {
    mountCards({ columns, rows });
    const [current, next] = [byId("cell-r1-current"), byId("cell-r1-next")];
    expect(current.textContent).toBe(`Current value: ${OLD_IBAN}`);
    expect(next.textContent).toBe("New value: DE89");
    expect(byId("card-meta-r1").contains(current)).toBe(true);
    expect(current.parentElement).not.toBe(next.parentElement);
    // The value moves below its label as one piece before it breaks inside.
    expect(lineValueOf("cell-r1-current")?.textContent).toBe(OLD_IBAN);
  });

  test("an amount puts its name left and the figure right, a text value stays inline", () => {
    mountCards({ columns, rows });
    expect(classesOf("cell-r1-paid")).toContain("justify-between");
    expect(byId("cell-r1-paid").firstElementChild?.textContent).toBe("Paid");
    expect(byId("cell-r1-paid").textContent).not.toContain("Paid:");
    expect(classesOf("cell-r1-next")).not.toContain("justify-between");
  });

  test("a figure that shares its line (narrowInline) stays inline", () => {
    mountCards({ columns, rows });
    expect(classesOf("cell-r1-count")).not.toContain("justify-between");
    expect(byId("cell-r1-count").textContent).toBe("Debits: 3");
  });

  test("a date keeps date and time together when the line runs out of room", () => {
    mountCards({ columns, rows });
    expect(lineValueOf("cell-r1-at")?.className).toContain("whitespace-nowrap");
    expect(lineValueOf("cell-r1-by")?.className).not.toContain("whitespace-nowrap");
  });

  test("the wide table keeps the label in the header only", () => {
    mountCards({ columns, rows }, WIDE);
    expect(byId("cell-r1-current").textContent).toBe(OLD_IBAN);
  });
});

describe("DataTable card buttons", () => {
  const cardButtons = (rowId: string) => within(byId(`row-${rowId}-card-buttons`));

  test("display button actions stand under the card, the rest stay in the kebab", () => {
    const onTrigger = mock();
    const action = (id: string) => ({ id, label: id, onTrigger });
    const button = { display: "button" } as const;
    const onlyBob = (row: { id: string }) => row.id === "r2";
    mountCards({
      rowActions: [
        { ...action("Pay"), ...button },
        action("A"),
        action("B"),
        { ...action("Hidden"), ...button, isVisible: onlyBob },
      ],
    });
    const labels = (rowId: string) =>
      cardButtons(rowId)
        .getAllByRole("button")
        .map((element) => element.textContent);
    expect(labels("r1")).toEqual(["Pay"]);
    expect(labels("r2")).toEqual(["Pay", "Hidden"]);
  });

  test("a card button runs its action once and does not open the row", () => {
    const onRowClick = mock();
    const onTrigger = mock();
    const pay = { id: "pay", label: "Pay", display: "button", onTrigger } as const;
    mountCards({ onRowClick, rowActions: [pay] });
    fireEvent.click(cardButtons("r1").getByText("Pay"));
    expect(onTrigger).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();
  });
});

describe('DataTable frame "card"', () => {
  const pager = { page: 1, limit: 2, total: 5, onPageChange: mock() };

  test.each([
    ["a full-height list", true],
    ["an embedded table", false],
  ])("from sm %s sits with its pager in one bordered card", (_name, scrollBody) => {
    mountTable({ pager, frame: "card", scrollBody });
    expect(classesOf("t-frame")).toEqual(expect.arrayContaining(["rounded-lg", "border"]));
    within(byId("t-frame")).getByTestId("t");
    within(byId("t-frame")).getByTestId("t-pager");
  });

  test("cards between sm and md: the list inside the frame has no second top line", () => {
    mountTable({ pager, frame: "card", scrollBody: true }, 700);
    const list = within(byId("t-frame")).getByRole("list");
    expect(list.classList.contains("border-t")).toBe(false);
  });

  test("without frame there is no card around the table", () => {
    mountTable({ pager, scrollBody: true });
    expect(absent("t-frame")).toBe(true);
  });

  test("below sm every card is a bordered, rounded card and there is no outer frame", () => {
    mountCards({ pager, frame: "card" });
    expect(absent("t-frame")).toBe(true);
    expect(classesOf("row-r1")).toEqual(expect.arrayContaining(["rounded-lg", "border"]));
    expect(byId("row-r1").parentElement?.classList.contains("gap-2")).toBe(true);
  });

  test("below sm without frame the cards stay flat rows", () => {
    mountCards({ pager });
    expect(classesOf("row-r1")).not.toContain("rounded-lg");
  });
});
