// layout.mode "tabs": which tab opens, what it queries, how it is labelled and counted.

import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { ExtensionSectionProps } from "../../index.ts";
import {
  click,
  type DetailOverrides,
  type DetailSetup,
  isHiddenOnPhone,
  mountDetail,
  ORDER_ID,
  ORDER_QUERY,
  order,
  PAYMENTS_QUERY,
  part,
  paymentRows,
  paymentsList,
  queryAction,
  queryPart,
  type Row,
  type Sections,
  twoTabs,
  withSwitchingTabs,
} from "./_projection-detail-stage.tsx";
import { act, screen, waitFor } from "./test-utils.tsx";

type Section = Sections[number];
type Page = Awaited<ReturnType<typeof mountDetail>>;

const AfterForm = ({ activeTabId }: ExtensionSectionProps): ReactNode => (
  <div data-testid="after-form">{`tab:${activeTabId}`}</div>
);

const INVOICES_QUERY = "shop:query:order:invoices";
const invoicesList = { ...paymentsList, title: "Invoices", query: INVOICES_QUERY };
const overview = { id: "overview", title: "Overview", fields: ["name"] };
const history = { id: "history", title: "History", fields: ["customer"] };

const mountTabs = (sections: Sections = twoTabs, setup?: DetailSetup, rest?: DetailOverrides) =>
  mountDetail({ tabs: true, sections, ...rest }, setup);
const selectedTab = () => screen.getByRole("tab", { selected: true }).textContent;
const tabLabels = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
const asked = ({ queries }: Page) => queries.map((query) => query.type);

describe("queries of the active tab", () => {
  const listTabs: Sections = [
    overview,
    { id: "payments", ...paymentsList },
    { id: "invoices", ...invoicesList },
  ];

  test("first render asks for the record only, not for the lists of inactive tabs", async () => {
    const page = await mountTabs(listTabs);
    expect(asked(page)).toEqual([ORDER_QUERY]);
    // RenderEdit's own form title would repeat the active tab's label.
    expect(screen.queryByTestId("render-edit-form-title")).toBeNull();
  });

  test("a click switches the section without a remount or a second record query", async () => {
    const page = await mountTabs(listTabs, { frame: withSwitchingTabs });
    screen.getByTestId("field-name");
    await click(part("tabs-payments"));
    await waitFor(() => expect(asked(page)).toEqual([ORDER_QUERY, PAYMENTS_QUERY]));
    expect(screen.queryByTestId("field-name")).toBeNull();
  });

  test("?tab= selects its list, which brings no Section card of its own", async () => {
    const page = await mountTabs(listTabs, { tab: "payments" });
    await waitFor(() => expect(asked(page)).toEqual([ORDER_QUERY, PAYMENTS_QUERY]));
    expect(screen.queryByTestId("field-name")).toBeNull();
    // The DataTable already draws its own card frame; a Section card would double it up.
    expect(screen.queryByTestId("related-list-Payments")).toBeNull();
  });

  test("stacked sections all load, without tabs but with form title and Section card", async () => {
    const page = await mountDetail({ sections: [overview, paymentsList, invoicesList] });
    screen.getByTestId("field-name");
    await waitFor(() => expect(asked(page)).toEqual([ORDER_QUERY, PAYMENTS_QUERY, INVOICES_QUERY]));
    expect(queryPart("tabs")).toBeNull();
    screen.getByTestId("render-edit-form-title");
    screen.getByTestId("related-list-Payments");
  });
});

describe("the tab that opens", () => {
  const onActive = { when: { field: "state", eq: "active" }, tab: "history" };
  const onDone = { when: { field: "state", eq: "done" }, tab: "overview" };

  test.each<[string, DetailOverrides["initialTab"], string | undefined, string]>([
    ["the first matching initialTab rule", [onDone, onActive], undefined, "History"],
    [
      "the first tab without a matching rule",
      [{ ...onDone, tab: "history" }],
      undefined,
      "Overview",
    ],
    ["an explicit ?tab over the rules", [onActive], "overview", "Overview"],
    ["the first tab for an unknown ?tab", undefined, "no-such-tab", "Overview"],
  ])("is %s", async (_name, initialTab, tab, expected) => {
    await mountTabs(twoTabs, { tab }, { initialTab });
    expect(selectedTab()).toBe(expected);
  });

  test("slots.afterForm renders under the sections and receives its id", async () => {
    const slots = { afterForm: { react: { __component: "AfterForm" } } };
    await mountTabs(twoTabs, { tab: "history", extensions: { AfterForm } }, { slots });
    expect(screen.getByTestId("after-form").textContent).toBe("tab:history");
  });

  test.each([
    ["shown on a listed tab", "history", true],
    ["hidden on another tab", "overview", false],
  ])("decides on a header action with showOnTabs: %s", async (_name, tab, visible) => {
    const archive = { id: "archive", label: "Archive", handler: "shop:write:archive" };
    await mountTabs(twoTabs, { tab }, { actions: [{ ...archive, showOnTabs: ["history"] }] });
    expect(queryAction("archive") !== null).toBe(visible);
  });
});

describe("several blocks in one tab", () => {
  const composite: Sections = [
    overview,
    { ...paymentsList, id: "overview", title: "Your payments", readOnly: true },
    { id: "overview", kind: "stepList", title: "How it works", field: "steps" },
    { id: "chat", title: "Chat", fields: ["name"], visibleWhen: { field: "state", ne: "ended" } },
    history,
  ];
  const record = {
    ...order,
    steps: [
      { title: "Offer sent", status: "Done", statusTone: "ok", description: "Seller knows" },
      { title: "Meet up" },
      { description: "dropped: no title" },
    ],
  };
  const mountComposite = (state: string, tab?: string) =>
    mountTabs(composite, {
      record: { ...record, state },
      answers: { [PAYMENTS_QUERY]: paymentRows },
      tab,
    });

  test("share one tab button and show fields, list and numbered steps together", async () => {
    await mountComposite("active");
    expect(tabLabels()).toEqual(["Overview", "Chat", "History"]);
    await screen.findByText("42");
    for (const text of [
      "Loft 4B",
      "Your payments",
      "How it works",
      "Offer sent",
      "Done",
      "Seller knows",
      "Meet up",
    ]) {
      screen.getByText(text);
    }
    expect(screen.queryByText("dropped: no title")).toBeNull();
    expect(screen.getByTestId("step-list-step-0").textContent).toContain("1");
    expect(screen.getByTestId("step-list-step-1").textContent).toContain("2");
  });

  test("a hidden tab leaves the strip, and ?tab= on it opens the first visible one", async () => {
    await mountComposite("ended", "chat");
    expect(tabLabels()).toEqual(["Overview", "History"]);
    expect(selectedTab()).toBe("Overview");
    screen.getByText("How it works");
  });
});

describe("description per tab", () => {
  const described: Section[] = [
    { ...overview, description: "Master data." },
    {
      id: "location",
      title: "Location",
      description: "Where it is.",
      groups: [{ title: "Address", fields: ["address"] }],
    },
    { id: "payments", ...paymentsList, description: "Everything paid so far." },
  ];

  test.each<[string, string, readonly Row[], readonly string[]]>([
    ["fields", "overview", [], ["Master data."]],
    ["groups", "location", [], ["Where it is.", "Address"]],
    ["relatedList with rows", "payments", paymentRows, ["Everything paid so far.", "42"]],
    ["empty relatedList", "payments", [], ["Everything paid so far."]],
  ])("%s", async (_name, tab, rows, texts) => {
    await mountTabs(described, { tab, answers: { [PAYMENTS_QUERY]: rows } });
    for (const text of texts) await screen.findByText(text);
  });
});

describe("tab name and section title", () => {
  test.each<[string, { tabLabel?: string; showTitleInTab?: true }, string, number]>([
    ["the title names the tab and is not repeated below", {}, "Bound resources", 1],
    ["tabLabel names the tab, the title stays hidden", { tabLabel: "Resources" }, "Resources", 0],
    [
      "showTitleInTab keeps the title on the card next to the tabLabel",
      { tabLabel: "Resources", showTitleInTab: true },
      "Resources",
      1,
    ],
  ])("%s", async (_name, options, tabName, titles) => {
    await mountTabs([
      { id: "bound", title: "Bound resources", fields: ["name"], ...options },
      history,
    ]);
    expect(tabLabels()).toEqual([tabName, "History"]);
    expect(screen.queryAllByText("Bound resources")).toHaveLength(titles);
  });

  test("of two sections in one tab only the first drops its title, the tab shows it", async () => {
    await mountTabs([
      { id: "a", title: "Alpha", fields: ["name"] },
      { id: "a", title: "Beta", fields: ["customer"] },
    ]);
    expect(screen.getAllByText("Alpha")).toHaveLength(1);
    expect(screen.getAllByText("Beta")).toHaveLength(1);
  });

  test("narrowTabs false: no strip on the phone, other tabs' sections only there", async () => {
    const layout = { mode: "tabs", narrowTabs: false } as const;
    const { unmount } = await mountDetail({ layout: { ...layout, sections: twoTabs } });
    expect(isHiddenOnPhone(part("tabs"))).toBe(true);
    expect(screen.getByText("Jamie Rivera").closest("[class~='sm:hidden']")).not.toBeNull();
    unmount();
    // hideOnNarrow in another tab: neither on the phone nor under the active tab.
    await mountDetail({
      layout: { ...layout, sections: [overview, { ...history, hideOnNarrow: true }] },
    });
    expect(screen.queryByText("Jamie Rivera")).toBeNull();
  });
});

describe("count badge", () => {
  test("countField carries the record's count, other tabs stay unchanged", async () => {
    await mountTabs([{ ...overview, countField: "overdueDays" }, history]);
    expect(part("tabs-overview-count").textContent).toBe("3");
    expect(queryPart("tabs-history-count")).toBeNull();
  });

  const counted: Sections = [overview, { id: "payments", ...paymentsList, count: true as const }];
  const total = (count: number) => ({ rows: [], nextCursor: null, total: count });

  test("a relatedList count is the total, asked with limit 1 and totalCount", async () => {
    const { queries } = await mountTabs(counted, { answers: { [PAYMENTS_QUERY]: total(5) } });
    await waitFor(() => expect(part("tabs-payments-count").textContent).toBe("5"));
    expect(queries.find((query) => query.type === PAYMENTS_QUERY)?.payload).toEqual({
      id: ORDER_ID,
      limit: 1,
      totalCount: true,
    });
    expect(queryPart("tabs-overview-count")).toBeNull();
  });

  test("the count of the previous record disappears on the next record", async () => {
    const second = Promise.withResolvers<Row>();
    const page = await mountTabs(counted, {
      answers: { [PAYMENTS_QUERY]: ({ id }) => (id === "o-2" ? second.promise : total(5)) },
    });
    await waitFor(() => expect(part("tabs-payments-count").textContent).toBe("5"));
    page.update({ entityId: "o-2" });
    await waitFor(() => expect(queryPart("tabs-payments-count")).toBeNull());
    await act(async () => second.resolve(total(2)));
    await waitFor(() => expect(part("tabs-payments-count").textContent).toBe("2"));
  });
});

describe("cards around the active tab", () => {
  const cards = () => document.querySelectorAll("[data-slot=card]");

  test("with a header: the head card plus one card for the fields", async () => {
    await mountTabs(twoTabs, {}, { header: { title: "name" } });
    expect(cards()).toHaveLength(2);
  });

  test("a relatedList runs full-bleed without a card", async () => {
    const answers = { [PAYMENTS_QUERY]: paymentRows };
    await mountTabs([overview, { id: "payments", ...paymentsList }], { tab: "payments", answers });
    const row = await screen.findByTestId("row-pay-1");
    expect(cards()).toHaveLength(0);
    expect(row.closest(".p-6")).toBeNull();
  });

  test("a writeForm gets the same card, its submit sits in the form footer", async () => {
    const note: Section = {
      id: "note",
      kind: "writeForm",
      title: "Add note",
      fieldDefs: { body: { type: "text" } },
      fields: ["body"],
      handler: "shop:write:add-note",
    };
    await mountTabs([overview, note], { tab: "note" });
    expect(cards()).toHaveLength(1);
    const submit = screen.getByTestId("write-form-section-submit");
    expect(submit.closest("[data-testid^=render-edit-form-actions]")).not.toBeNull();
  });

  test("no sections left renders without crashing", async () => {
    await mountTabs([]);
    expect(screen.queryAllByTestId(/^kumiko-screen-projection-detail-tabs-/)).toHaveLength(0);
  });
});
