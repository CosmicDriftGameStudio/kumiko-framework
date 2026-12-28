// What a record tells the user to do next: hint cells and row tone in lists,
// breadcrumb, summary, banner, steps and progress on the detail page.

import { describe, expect, mock, test } from "bun:test";
import type {
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { part, queryPart, type Row, showDetail } from "./_projection-detail-stage.tsx";
import { col, mountTable, PHONE, rowsOf, WIDE } from "./_table-stage.tsx";
import {
  fireEvent,
  type MockWriteHandler,
  mountScreen,
  precedes,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  waitFor,
} from "./test-utils.tsx";

restoreViewportWidthAfterEach();

const shown = (text: string) => screen.queryByText(text) !== null;
const why = () => screen.getByRole("button", { name: "Why?" });

describe("hint cells and row tone in a projectionList", () => {
  const orders: ProjectionListScreenDefinition = {
    id: "orders",
    type: "projectionList",
    query: "app:query:order:list",
    rowToneField: "tone",
    columns: [
      { field: "name" },
      { field: "next", hint: { detailField: "due", reasonField: "why" } },
    ],
  };
  const order = { id: "o1", name: "Order 1", next: "Call customer", due: "today", why: "Late" };

  test("the row carries the tone stripe, the hint shows sentence, detail and tone", async () => {
    mountScreen(orders, { data: { rows: [{ ...order, tone: "bad" }], nextCursor: null } });
    const row = (await screen.findByText("Order 1")).closest("tr");
    expect(row?.className).toContain("--color-status-bad");
    const hint = screen.getByText("Call customer").closest("[data-hint-tone]");
    expect(hint?.getAttribute("data-hint-tone")).toBe("bad");
    expect(shown("today")).toBe(true);
  });

  test("an empty hint shows the default label, a filled one opens its reason on demand", async () => {
    const rows = [
      { ...order, next: "", tone: "ok" },
      { ...order, id: "o2", next: "Ship it", why: "Paid already", tone: "ok" },
    ];
    mountScreen(orders, { data: { rows, nextCursor: null } });
    expect((await screen.findAllByText("Nothing open")).length).toBe(1);
    expect(shown("Paid already")).toBe(false);
    fireEvent.click(why());
    expect(shown("Paid already")).toBe(true);
  });

  const mountOpener = (next: string) => {
    const onRowClick = mock();
    const hint = { emptyLabel: "Nothing open", reasonLabel: "Why?", reasonField: "why" };
    mountTable({
      columns: [col("next", { hint })],
      rows: rowsOf({ next, why: "Paid already" }),
      onRowClick,
      rowActions: [{ id: "open", label: "Open", rowClick: true, onTrigger: mock() }],
    });
    return onRowClick;
  };

  test("an empty hint in the first cell is still the button that opens the row", () => {
    const onRowClick = mountOpener("");
    expect(screen.getByText("Nothing open").tagName).toBe("BUTTON");
    fireEvent.click(screen.getByText("Nothing open"));
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });

  test("in the first cell the sentence opens the row, the reason keeps its own toggle", () => {
    const onRowClick = mountOpener("Ship it");
    expect(shown("Paid already")).toBe(false);
    fireEvent.click(screen.getByText("Ship it"));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    fireEvent.click(why());
    expect(shown("Paid already")).toBe(true);
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });
});

const chain = {
  title: "Order to cash",
  currentIndex: 1,
  steps: [
    { id: "placed", label: "Placed", done: true },
    { id: "paid", label: "Paid", done: false, detail: "312 EUR open" },
    { id: "sent", label: "Sent", done: false },
  ],
};
const guided = {
  id: "o-1",
  name: "Order 1",
  path: [{ label: "Orders" }, { label: "Order 1" }],
  line: "Waiting for payment",
  shortLine: "Unpaid",
  tone: "warn",
  notice: { title: "Overdue", text: "14 days late", tone: "bad" },
  steps: [
    { id: "s1", title: "Send reminder", detail: "by Friday", why: "No payment yet" },
    { id: "s2", title: "Escalate" },
  ],
};
const archive = {
  kind: "writeHandler" as const,
  id: "archive",
  label: "Archive it",
  handler: "shop:write:order:archive",
  icon: "archive" as const,
};

type Overrides = Partial<ProjectionDetailScreenDefinition>;
type Setup = { readonly write?: MockWriteHandler; readonly tab?: string };

/** The guided order with these record values. */
async function openGuided(record: Row = {}, overrides: Overrides = {}, setup: Setup = {}) {
  const { write, ...rest } = setup;
  showDetail(
    {
      breadcrumb: { field: "path" },
      summary: { field: "line", toneField: "tone" },
      banner: { field: "notice", actions: [archive] },
      progress: { field: "progress" },
      steps: { field: "steps", actions: [{ ...archive, id: "close", label: "Close it" }] },
      ...overrides,
    },
    { record: { ...guided, ...record }, server: { ...(write && { write }) }, ...rest },
  );
  await screen.findByTestId("render-edit-form");
}

describe("guidance blocks of a projectionDetail", () => {
  test("breadcrumb, summary, banner and steps come from the record", async () => {
    await openGuided();
    expect(part("breadcrumb").textContent).toContain("Orders");
    expect(part("summary").textContent).toBe("Waiting for payment");
    expect(part("banner").textContent).toContain("Overdue");
    expect(part("banner").textContent).toContain("14 days late");
    expect(part("steps").textContent).toContain("Send reminder");
    expect(part("steps").textContent).toContain("Escalate");
  });

  test("empty values drop their blocks, only empty steps stay with their label", async () => {
    await openGuided({ notice: null, line: "", path: [], steps: [], progress: [] });
    const blocks = ["banner", "summary", "breadcrumb", "steps"];
    expect(blocks.filter((name) => queryPart(name) !== null)).toEqual(["steps"]);
    expect(screen.queryByTestId("record-progress-0")).toBeNull();
  });

  test("erased personal data drops its block instead of reading the marker", async () => {
    await openGuided({ line: PII_ERASED_SENTINEL });
    expect(queryPart("summary")).toBeNull();
  });

  test("only the declared blocks are drawn, whatever else the record holds", async () => {
    showDetail({ summary: { field: "line" } }, { record: { ...guided, progress: [chain] } });
    await screen.findByTestId("render-edit-form");
    const blocks = ["banner", "summary", "breadcrumb", "steps"];
    expect(blocks.filter((name) => queryPart(name) !== null)).toEqual(["summary"]);
    expect(screen.queryByTestId("record-progress-0")).toBeNull();
  });

  test("the reason of a step sits behind a toggle", async () => {
    await openGuided();
    expect(shown("No payment yet")).toBe(false);
    fireEvent.click(why());
    expect(shown("No payment yet")).toBe(true);
  });

  test("a step without a title is dropped", async () => {
    await openGuided({ steps: [{ id: "s0", title: "", tone: "bad" }, ...guided.steps] });
    expect(part("steps").querySelector("[data-tone='bad']")).toBeNull();
    expect(part("steps").textContent).toContain("Escalate");
  });

  test("a step action writes with the id of the shown record", async () => {
    const write = mock<MockWriteHandler>(async () => ({ isSuccess: true, data: {} }));
    await openGuided({ steps: [{ id: "s1", title: "Send reminder" }] }, {}, { write });
    fireEvent.click(screen.getByRole("button", { name: "Close it" }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write.mock.calls.map(([type, payload]) => [type, payload])).toEqual([
      ["shop:write:order:archive", { id: "o-1" }],
    ]);
  });

  // Otherwise the key of the step would be sent as the record id.
  test("a singleton record without an id offers no step action", async () => {
    await openGuided({ id: undefined }, { singleton: true });
    expect(shown("Send reminder")).toBe(true);
    expect(screen.queryByRole("button", { name: "Close it" })).toBeNull();
  });

  test.each([
    ["on the listed tab", "details", true],
    ["not on another tab", "overview", false],
  ])("a summary with showOnTabs is shown %s", async (_name, tab, visible) => {
    const sections = ["overview", "details"].map((id) => ({ id, title: id, fields: ["name"] }));
    await openGuided(
      {},
      { summary: { field: "line", showOnTabs: ["details"] }, layout: { mode: "tabs", sections } },
      { tab },
    );
    expect(part("banner").textContent).toContain("Overdue");
    expect(queryPart("summary") !== null).toBe(visible);
  });
});

describe("the banner of a projectionDetail", () => {
  test.each([
    ["stacked draws a bold title block", { layout: "stacked" as const }, "Overdue", undefined],
    ["by default the title is muted and inline", {}, undefined, "Overdue"],
  ])("%s", async (_name, extra, bold, muted) => {
    await openGuided({}, { banner: { field: "notice", ...extra } });
    expect(part("banner").querySelector("div.font-semibold")?.textContent).toBe(bold);
    expect(part("banner").querySelector("div.text-xs")?.textContent).toBe(muted);
  });

  test("an unknown tone falls back to info", async () => {
    await openGuided({ notice: { title: "Overdue", tone: "loud" } });
    expect(part("banner").getAttribute("data-variant")).toBe("info");
  });

  test.each([
    ["spins while busy", { title: "Syncing", tone: "neutral", busy: true }, true],
    ["is still otherwise", guided.notice, false],
  ])("the icon %s", async (_name, notice, spinning) => {
    await openGuided({ notice });
    const icon = part("banner").querySelector("svg")?.getAttribute("class") ?? "";
    expect(icon.includes("animate-spin")).toBe(spinning);
  });

  test.each([
    ["before the banner by default", {}, true],
    ["after it with after-guidance", { metricsPlacement: { wide: "after-guidance" } }, false],
  ] as const)("metrics sit %s", async (_name, extra, metricsFirst) => {
    await openGuided({}, { metrics: [{ field: "name", label: "Name" }], ...extra });
    expect(precedes(part("metric-name"), part("banner"))).toBe(metricsFirst);
  });
});

test("erased personal data reads as deleted in breadcrumb, banner, steps and progress", async () => {
  const erased = PII_ERASED_SENTINEL;
  await openGuided({
    path: [{ label: erased }],
    notice: { title: erased, text: erased, narrowTitle: erased, narrowText: erased },
    steps: [
      { id: "s1", title: erased, detail: erased, why: erased, whyTitle: erased, whyOpen: true },
      { id: "s2", title: "{who} waits", i18nKey: "demo.waits", params: { who: erased } },
    ],
    progress: [{ ...chain, title: erased, steps: [{ id: "a", label: erased, done: false }] }],
  });
  expect(document.body.textContent).not.toContain(erased);
  expect(screen.getAllByText("Deleted").length).toBeGreaterThan(3);
});

describe("the progress of a projectionDetail", () => {
  const progressText = (id: string) => screen.getByTestId(`record-progress-${id}`).textContent;

  test("each chain is a step bar with heading, done steps and what is up next", async () => {
    await openGuided({ progress: [chain, { ...chain, title: "Fulfilment" }] });
    expect(progressText("0")).toContain("Order to cash");
    expect(progressText("1")).toContain("Fulfilment");
    expect(progressText("0-bar")).toContain("DonePlaced");
    const current = screen.getByTestId("record-progress-0-bar").querySelector("[aria-current]");
    expect(current?.getAttribute("aria-current")).toBe("step");
    expect(current?.textContent).toContain("Paid");
    expect(progressText("0-up-next")).toMatch(/Up next.*Paid.*312 EUR open/);
  });

  test("a value that is no list of chains draws nothing", async () => {
    await openGuided({ progress: "not a list" });
    expect(screen.queryByTestId("record-progress-0")).toBeNull();
  });

  test("beside the steps a chain says which step it is on", async () => {
    const progress = { field: "progress", placement: "beside-steps" as const };
    await openGuided({ progress: [chain] }, { progress });
    expect(progressText("0")).toContain("Step 2 of 3");
  });

  test("hideOnNarrow hides the chain on phones", async () => {
    await openGuided(
      { progress: [chain] },
      { progress: { field: "progress", hideOnNarrow: true } },
    );
    const hidden = screen.getByTestId("record-progress-0").closest(".max-sm\\:hidden");
    expect(hidden).not.toBeNull();
  });
});

describe("guidance blocks on a phone", () => {
  const five = { steps: ["a", "b", "c", "d", "e"].map((id) => ({ id, title: `Step ${id}` })) };
  const limited = (narrowLimit: number, extra = {}) => ({
    steps: { field: "steps", narrowLimit, ...extra },
  });

  test.each([
    ["narrowField replaces the summary", PHONE, "Unpaid"],
    ["a wide screen keeps the full summary", WIDE, "Waiting for payment"],
  ])("%s", async (_name, width, sentence) => {
    setViewportWidth(width);
    await openGuided({}, { summary: { field: "line", narrowField: "shortLine" } });
    expect(part("summary").textContent).toBe(sentence);
  });

  test("narrowLimit folds the rest of the steps behind a toggle", async () => {
    setViewportWidth(PHONE);
    await openGuided(five, limited(3));
    expect([shown("Step a"), shown("Step d")]).toEqual([true, false]);
    fireEvent.click(screen.getByText("2 more steps"));
    expect(shown("Step e")).toBe(true);
    fireEvent.click(screen.getByText("Show fewer steps"));
    expect(shown("Step d")).toBe(false);
  });

  // A key without a bundle entry is shown as it is, so the text proves which key was asked.
  test.each([
    ["one hidden step reads as one step", limited(4), "1 more step"],
    [
      "narrowMoreLabel is the plural base key",
      limited(4, { narrowMoreLabel: "app.steps.more" }),
      "app.steps.more.one",
    ],
  ])("%s", async (_name, overrides, toggle) => {
    setViewportWidth(PHONE);
    await openGuided(five, overrides);
    expect(screen.getByText(toggle).textContent).toBe(toggle);
  });

  test("a wide screen shows all steps", async () => {
    setViewportWidth(WIDE);
    await openGuided(five, limited(3));
    expect([shown("Step e"), shown("2 more steps")]).toEqual([true, false]);
  });
});
