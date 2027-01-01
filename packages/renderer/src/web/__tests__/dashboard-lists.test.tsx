// List panels on a wide screen; the phone forms are in dashboard-narrow.test.tsx.
import { describe, expect, setSystemTime, test } from "bun:test";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import userEvent from "@testing-library/user-event";
import { DraftStorageProvider } from "../../context/draft-storage-context.tsx";
import { EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import { createBrowserDraftStorage } from "../app/draft-storage.ts";
import { LINK_BUTTON_CLASS, LINK_BUTTON_PRIMARY_CLASS } from "../primitives/data-table-cell.tsx";
import {
  type DashboardSetup,
  findPanel,
  list,
  never,
  type PanelOf,
  resetBrowserAfterEach,
  showDashboard,
} from "./_dashboard-stage.tsx";
import { click, fireEvent, screen, typeInto, waitFor, within } from "./test-utils.tsx";

resetBrowserAfterEach();

type Columns = PanelOf<"list">["columns"];
type ListOptions = Partial<PanelOf<"list">>;

function showList(
  columns: Columns,
  rows: readonly object[],
  extra?: ListOptions,
  setup?: DashboardSetup & { readonly answer?: object },
) {
  const { answer, ...rest } = setup ?? {};
  const answers = { open: { rows, ...answer } };
  return showDashboard(list("open", columns, extra), answers, { locale: "en", ...rest });
}
const cellOf = (text: string) => screen.getByText(text).closest("td") as HTMLElement;
const openLinks = () => screen.queryAllByRole("link", { name: "Open" });
const hrefOf = (link: HTMLElement | undefined) => link?.getAttribute("href") ?? "";
const statusDot = () => document.body.querySelector("[data-status-dot]");

describe("cells", () => {
  test("bar columns render bar and percent, badge columns a toned pill with a dot", async () => {
    const state = { field: "state", display: "badge" as const, badgeToneField: "tone" };
    showList(
      ["name", { field: "share", display: "bar" }, state],
      [{ id: "j1", name: "Nightly", share: 0.5, state: "Failed", tone: "negative" }],
    );
    await screen.findByText("Nightly");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
    screen.getByText("50%");
    expect(screen.getByText("Failed").className).toContain("bg-status-bad-surface");
    expect(statusDot()).not.toBeNull();
  });

  test("badgeDot: false draws the badge without its dot", async () => {
    const state = { field: "state", display: "badge", badgeDot: false } as const;
    showList(["title", state], [{ title: "Remind", state: "7 open" }]);
    await screen.findByText("7 open");
    expect(statusDot()).toBeNull();
  });

  test("badgeIcon sparkles draws the soft AI pill with an icon and no dot", async () => {
    const ai = { field: "ai", display: "badge", badgeToneField: "tone" } as const;
    const rows = [{ title: "Remind", ai: "AI", tone: "muted" }];
    showList(["title", { ...ai, badgeIcon: "sparkles" }], rows);
    const pill = (await screen.findByText("AI")).closest("span");
    expect(pill?.className).toContain("bg-primary/10");
    expect(pill?.querySelector("svg")).not.toBeNull();
    expect(statusDot()).toBeNull();
  });

  test("a leading badge column renders inline before the title, in the same cell", async () => {
    const title = { field: "title", hint: { detailField: "due", plainSentence: true } } as const;
    const rows = [{ title: "Task 0", tone: "warn", due: "Due 0" }];
    showList([{ field: "tone", display: "badge" }, title], rows);
    await screen.findByText("Task 0");
    expect(cellOf("Task 0").textContent).toContain("warn");
    expect(cellOf("Task 0").textContent).toContain("Due 0");
  });

  test("emptyPlaceholder false leaves an empty cell blank, the default draws one", async () => {
    const note = { field: "note", emptyPlaceholder: false } as const;
    showList(["name", note, "other"], [{ name: "Nightly", note: "", other: "" }]);
    await screen.findByText("Nightly");
    expect(screen.getAllByText(EMPTY_VALUE_PLACEHOLDER)).toHaveLength(1);
  });

  test("button columns draw the link as a button, variant primary as the filled one", async () => {
    const column = (field: string, extra: object = {}) => ({
      field,
      display: "button" as const,
      linkScreenField: "screen",
      ...extra,
    });
    const columns = ["name", column("plain"), column("main", { variant: "primary" })];
    const row = { name: "Invoice 1", plain: "Remind", main: "Send", screen: "invoice-detail" };
    showList(columns, [row]);
    const outline = await screen.findByRole("link", { name: "Remind" });
    const primary = screen.getByRole("link", { name: "Send" });
    for (const token of LINK_BUTTON_CLASS.split(" ")) expect(outline.className).toContain(token);
    for (const token of LINK_BUTTON_PRIMARY_CLASS.split(" ")) {
      expect(primary.className).toContain(token);
    }
    expect(outline.className).not.toBe(primary.className);
  });

  test("datetime columns format ISO strings via the locale, an invalid one is not shown", async () => {
    showList(
      ["name", { field: "at", display: "datetime" }],
      [{ name: "Nightly", at: "2026-10-01T12:34:56.789Z" }, { at: "not-a-date" }],
    );
    await screen.findByText(/Oct 1, 2026/);
    expect(screen.queryByText("2026-10-01T12:34:56.789Z")).toBeNull();
    expect(screen.queryByText("not-a-date")).toBeNull();
  });

  test("a date FormatSpec shows the formatted date, an empty one a placeholder", async () => {
    const due = { field: "due", renderer: { format: "date", dateStyle: "medium" } as const };
    showList(
      ["title", due],
      [
        { title: "A", due: "2026-11-16" },
        { title: "B", due: null },
      ],
    );
    await screen.findByText("Nov 16, 2026");
    expect(screen.queryByText("2026-11-16")).toBeNull();
    expect(screen.getAllByText(EMPTY_VALUE_PLACEHOLDER)).toHaveLength(1);
  });

  test("text cells translate i18n keys and leave other strings untouched", async () => {
    const names = ["kumiko.actions.create", "sessions:job:cleanup", "plain text"];
    showList(
      ["name"],
      names.map((name) => ({ name })),
    );
    await screen.findByText("plain text");
    expect(screen.queryByText("kumiko.actions.create")).toBeNull();
    screen.getByText("sessions:job:cleanup");
  });

  test("numbers and currency are right-aligned on one line in header and cell", async () => {
    const eur = { format: "currency", currency: "EUR", locale: "en-US" } as const;
    showList(
      [
        { field: "name", label: "Name" },
        { field: "amount", label: "Amount", renderer: eur },
        { field: "qty", label: "Qty", valueType: "number" },
      ],
      [{ name: "Nightly", amount: 4200, qty: 3 }],
    );
    await screen.findByText("Nightly");
    for (const token of ["text-right", "whitespace-nowrap"]) {
      expect(cellOf("€42.00").className).toContain(token);
      expect(cellOf("Nightly").className).not.toContain(token);
    }
    const headClass = (label: string) => screen.getByText(label).closest("th")?.className;
    expect(headClass("Amount")).toContain("text-right");
    expect(headClass("Qty")).toContain("text-right");
    expect(headClass("Name")).not.toContain("text-right");
  });

  test("an ellipsis column stays on one line, free text keeps wrapping", async () => {
    const when = { field: "when", ellipsis: true } as const;
    showList(["what", when], [{ what: "Episode 5 on YouTube", when: "Sun 06.12." }]);
    await screen.findByText("Episode 5 on YouTube");
    expect(cellOf("Sun 06.12.").className).toContain("whitespace-nowrap");
    expect(cellOf("Episode 5 on YouTube").className).not.toContain("whitespace-nowrap");
  });

  test.each([
    [{}, false],
    [{ showHeader: false }, true],
    [{ showHeader: true }, false],
  ])(
    "%p keeps the column name for screen readers, header hidden from sight: %p",
    async (extra, hidden) => {
      showList(["name"], [{ name: "Invoice 1" }], extra);
      await screen.findByText("Invoice 1");
      const row = cellOf("Invoice 1").closest("tr");
      expect(screen.queryAllByRole("columnheader")).toHaveLength(1);
      const head = row?.closest("table")?.querySelector("thead");
      expect(head?.className.includes("sr-only") ?? false).toBe(hidden);
    },
  );

  describe("reference columns", () => {
    const columns: Columns = [
      "title",
      { field: "plantId", refEntity: "plant", refLabelField: "name" },
    ];
    const plantDetail: ScreenDefinition = {
      id: "plant-detail",
      type: "projectionDetail",
      detailFor: "plant",
      query: "demo:query:plant:detail",
      layout: { sections: [] },
    };
    const showDeadlines = (setup?: DashboardSetup) =>
      showDashboard(
        list("open", columns),
        {
          open: { rows: [{ title: "Inspection", plantId: "p-123" }], nextCursor: null },
          "plant:list": { rows: [{ id: "p-123", name: "Boiler house" }], nextCursor: null },
        },
        setup,
      );

    test("show the target's label instead of the stored id", async () => {
      showDeadlines();
      await screen.findByText("Boiler house");
      expect(screen.queryByText("p-123")).toBeNull();
    });

    test("link the label to the target's detail screen", async () => {
      showDeadlines({ screens: [plantDetail] });
      const link = await screen.findByRole("link", { name: "Boiler house" });
      expect(hrefOf(link)).toBe("/plant-detail/p-123");
    });
  });
});

describe("row guidance", () => {
  const rows = [
    {
      id: "t1",
      title: "Send reminder",
      due: "until Friday",
      why: "The invoice is 14 days overdue.",
      tone: "warn",
    },
    { id: "t2", title: "", tone: "bad" },
  ];

  test("a hint column shows sentence, detail and tone, an empty label for a blank one", async () => {
    showList([{ field: "title", hint: { detailField: "due" } }], rows, { rowToneField: "tone" });
    const sentence = await screen.findByText("Send reminder");
    expect(sentence.closest("[data-hint-tone]")?.getAttribute("data-hint-tone")).toBe("warn");
    screen.getByText("until Friday");
    screen.getByText("Nothing open");
  });

  test("rowToneField draws a stripe, rowToneMarker dot a dot per row", async () => {
    const stripes = showList(["title"], rows, { rowToneField: "tone" });
    const cell = await screen.findByText("Send reminder");
    expect(cell.closest("tr")?.className).toContain("--color-status-warn");
    stripes.unmount();
    showList(["title"], rows, { rowToneField: "tone", rowToneMarker: "dot" });
    expect(await screen.findAllByTestId("dashboard-list-tone-dot")).toHaveLength(2);
  });

  test("the Why toggle reveals the reason and hides it again", async () => {
    showList([{ field: "title", hint: { reasonField: "why" } }], rows);
    const toggle = await screen.findByRole("button", { name: "Why?" });
    const reason = () => screen.queryByText("The invoice is 14 days overdue.");
    for (const open of [false, true, false]) {
      expect(toggle.getAttribute("aria-expanded")).toBe(String(open));
      expect(reason() !== null).toBe(open);
      await click(toggle);
    }
  });

  test("a reason open from the start closes and reopens with the (i), never doubled", async () => {
    const hint = {
      reasonField: "why",
      reasonOpenField: "whyOpen",
      reasonTitleField: "whyTitle",
      reasonLabel: "Why",
    };
    const why = { why: "Overdue 14 days.", whyOpen: true, whyTitle: "Rule 10" };
    showList([{ field: "title", hint }], [{ title: "Remind", ...why }]);
    const reason = /Overdue 14 days\./;
    await screen.findByText(reason);
    screen.getByText("Rule 10");
    const toggle = document.body.querySelector("[data-hint-reason-toggle]") as HTMLElement;
    fireEvent.click(toggle);
    expect(screen.queryByText(reason)).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getAllByText(reason)).toHaveLength(1);
  });

  test("linkScreenField and linkParamsField open the record, other keys become search params", async () => {
    const target = {
      target: "demo:screen:task-form",
      params: { entityId: "t1", prefill: "late", count: 3, returnTo: "row-chosen-back" },
    };
    const form: ScreenDefinition = {
      id: "task-form",
      type: "entityEdit",
      entity: "task",
      layout: { sections: [] },
    };
    const column = { field: "title", linkScreenField: "target", linkParamsField: "params" };
    showList([column], [{ title: "Send reminder", ...target }], {}, { screens: [form] });
    const href = hrefOf(await screen.findByRole("link", { name: "Send reminder" }));
    for (const part of ["/task-form/t1", "prefill=late", "count=3"]) expect(href).toContain(part);
    expect(href).not.toContain("entityId");
    expect(href).not.toContain("row-chosen-back");
  });
});

describe("head and footer", () => {
  const rows = [{ name: "A" }, { name: "B" }];
  const footerLink = { label: "demo:all-jobs", screen: "jobs" };
  const more = () => screen.queryByTestId("dashboard-list-more")?.textContent;
  const link = () => screen.queryByTestId("dashboard-list-footer-link")?.textContent;

  test.each<[string, ListOptions, object, RegExp | undefined, string | undefined]>([
    ["both with a total", { footerLink }, { total: 5 }, /3/, "demo:all-jobs"],
    ["no count without a total", { footerLink }, {}, undefined, "demo:all-jobs"],
    ["no link without a label", { footerLink: { screen: "jobs" } }, { total: 5 }, /3/, undefined],
  ])("remaining count and footer link: %s", async (_name, extra, answer, count, label) => {
    showList(["name"], rows, { showTotal: true, ...extra }, { answer });
    await screen.findByText("A");
    if (count === undefined) expect(more()).toBeUndefined();
    else expect(more()).toMatch(count);
    expect(link()).toBe(label);
  });

  test("the static subtitle shows while loading, the footer link does not", async () => {
    showDashboard(list("open", ["name"], { subtitle: "demo:sub", footerLink }), { open: never });
    await screen.findByText("demo:sub");
    expect(link()).toBeUndefined();
  });

  test("the title sits left and the subtitle right", async () => {
    showList(["name"], rows, { subtitle: "demo:sub", showTotal: true });
    const title = await screen.findByText("demo:open");
    const subtitle = document.querySelector("[data-slot=panel-subtitle]");
    expect(subtitle?.parentElement?.className).toContain("ml-auto");
    expect(title.closest("header")?.contains(subtitle)).toBe(true);
  });

  test.each([
    ["below", true],
    ["aside", false],
  ] as const)("subtitlePlacement %s: under the title: %p", async (subtitlePlacement, under) => {
    showList(["name"], rows, { subtitle: "Newest first", subtitlePlacement });
    const subtitle = await screen.findByText("Newest first");
    const title = screen.getByRole("heading", { name: "demo:open" });
    expect(subtitle.parentElement === title.parentElement).toBe(under);
  });

  test.each([
    [4, ["4"]],
    [0, []],
  ])("countBadge for %d shows %p next to the title", async (openCount, badges) => {
    const setup = { answer: { openCount } };
    showList(["name"], rows, { countBadge: { field: "openCount" } }, setup);
    await screen.findByText("A");
    expect(screen.queryAllByText(/^\d$/).map((badge) => badge.textContent)).toEqual(badges);
  });

  test("the title takes its labelParams from fields of the answer", async () => {
    const titled = { label: "demo.progress", labelParams: { done: "done", total: "total" } };
    const texts = { "demo.progress": "{done} of {total}" };
    showList(["name"], rows, titled, { texts, answer: { done: 2, total: 5 } });
    await screen.findByText("2 of 5");
  });

  test("a footnote is drawn below the table as a note", async () => {
    showList(["name"], rows, { footnote: "demo:source-note" });
    expect((await screen.findByRole("note")).textContent).toBe("demo:source-note");
    expect(within(await findPanel("open")).getByRole("note")).toBe(screen.getByRole("note"));
  });
});

describe("rowLink", () => {
  const detail: ScreenDefinition = {
    id: "task-detail",
    type: "projectionDetail",
    query: "demo:query:task:detail",
    idParam: "id",
    layout: { sections: [{ id: "main", title: "Main", fields: ["title"] }] },
  };
  type RowLink = PanelOf<"list">["rowLink"];

  async function showLinked(rowLink: RowLink, ...rows: readonly object[]) {
    const view = showDashboard(
      list("open", ["title"], { rowLink }),
      { open: { rows }, "task:detail": { id: "e0", title: "Task 0 detail" } },
      { screens: [detail], locale: "en" },
    );
    await screen.findByText("Task 0");
    return view;
  }
  const toDetail = { screen: "task-detail", paramField: "target" };
  const task = { id: "t0", title: "Task 0", target: { entityId: "e0" } };

  test("makes the row clickable and keeps the icon as a real link", async () => {
    await showLinked(toDetail, task, { id: "t1", title: "Task 1", target: "not-an-object" });
    expect(openLinks()).toHaveLength(2);
    expect(hrefOf(openLinks()[0])).toContain("e0");
    expect(screen.getByText("Task 0").closest("tr")?.className).toContain("cursor-pointer");
    fireEvent.click(screen.getByText("Task 0"));
    expect(window.location.href).toContain("e0");
    expect(screen.queryByTestId("toolbar-drawer-open")).toBeNull();
  });

  test("choosing from the row's menu runs that action only, without following the row", async () => {
    const rowActions = ["first", "second"].map((id) => ({
      kind: "drawer" as const,
      id,
      label: id,
      screen: "task-detail",
    }));
    showDashboard(
      list("open", ["title"], { rowLink: toDetail, rowActions }),
      { open: { rows: [task] }, "task:detail": { id: "e0", title: "Task 0 detail" } },
      { screens: [detail], locale: "en" },
    );
    await screen.findByText("Task 0");
    const before = window.location.href;
    const user = userEvent.setup();

    const row = screen.getByText("Task 0").closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { expanded: false }));
    await user.click(await screen.findByRole("menuitem", { name: "second" }));

    await screen.findByTestId("toolbar-drawer-second");
    expect(window.location.href).toBe(before);
  });

  test("screenField and paramsField take the target from the row, one without has no link", async () => {
    const linked = { ...task, screen: "demo:screen:task-detail" };
    const unlinked = { id: "t1", title: "Task 1", target: { entityId: "e1" } };
    await showLinked({ screenField: "screen", paramsField: "target" }, linked, unlinked);
    expect(openLinks()).toHaveLength(1);
    fireEvent.click(screen.getByText("Task 0"));
    expect(window.location.href).toContain("e0");
  });

  test.each([
    ["a string", "e0", /task-detail.*e0/],
    ["a number", 7, /task-detail.*7/],
    ["null opens the screen without an id", null, /^(?!.*null).*task-detail/],
  ])("paramField value %s", async (_name, target, href) => {
    await showLinked(toDetail, { ...task, target });
    expect(hrefOf(openLinks()[0])).toMatch(href);
  });

  test("presentation popup opens the detail in place, closing it reloads the list", async () => {
    const popup = { ...toDetail, presentation: "popup" as const };
    const { asked } = await showLinked(popup, task);
    const before = window.location.href;
    expect(hrefOf(openLinks()[0])).toMatch(/task-detail.*e0/);

    fireEvent.click(screen.getByText("Task 0"));
    await screen.findByTestId("toolbar-drawer-open");
    await screen.findByText("Task 0 detail");
    expect(asked("task:detail")).toContainEqual(expect.objectContaining({ id: "e0" }));
    expect(window.location.href).toBe(before);

    const loads = asked("open").length;
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("toolbar-drawer-open")).toBeNull());
    await waitFor(() => expect(asked("open").length).toBeGreaterThan(loads));
  });
});

describe("call list", () => {
  const callDrawer: ScreenDefinition = {
    id: "log-call",
    type: "actionForm",
    handler: "demo:write:log-call",
    fields: {},
    layout: { sections: [] },
  } as ScreenDefinition;
  const columns: Columns = ["name", { field: "phone", renderer: { format: "phone" } as const }];
  const rowActions = [
    { kind: "drawer" as const, id: "call", label: "Log call", screen: "log-call" },
  ];

  test("a row carries its button and a tappable number", async () => {
    showList(
      columns,
      [{ id: "c1", name: "Ada", phone: "+49 30 1234" }],
      { rowActions },
      {
        screens: [callDrawer],
      },
    );
    await screen.findByText("Ada");
    screen.getByRole("button", { name: "Log call" });
    expect(screen.getByRole("link", { name: "+49 30 1234" }).getAttribute("href")).toStartWith(
      "tel:",
    );
  });

  test("a hint detail stands muted under the bold name in the same cell", async () => {
    const hint = { detailField: "contact", plainSentence: true } as const;
    showList([{ field: "company", hint }, "step"], [{ company: "Acme", contact: "Jo Doe" }], {
      showHeader: false,
    });
    await screen.findByText("Acme");
    expect(cellOf("Jo Doe")).toBe(cellOf("Acme"));
    expect(screen.getByText("Jo Doe").className).toContain("text-muted-foreground");
  });

  test("a date column reads the next day as a word", async () => {
    setSystemTime(new Date("2027-03-10T12:00:00Z"));
    try {
      const due = { field: "due", renderer: { format: "date" } as const };
      showList(["name", due], [{ name: "Ada", due: "2027-03-11" }]);
      expect((await screen.findByText("tomorrow")).textContent).toBe("tomorrow");
    } finally {
      setSystemTime();
    }
  });

  test("on a phone a row without header row is a block with a call button", async () => {
    const hint = { detailField: "contact", plainSentence: true } as const;
    showList(
      [
        { field: "company", hint },
        "step",
        { field: "phone", label: "Phone", renderer: { format: "phone" } as const },
      ],
      [{ id: "c1", company: "Acme", contact: "Jo Doe", step: "Send offer", phone: "+49 30 1234" }],
      { showHeader: false, rowActions },
      { screens: [callDrawer], width: 390 },
    );
    const row = (await screen.findByText("Acme")).closest("li") as HTMLElement;
    expect(document.querySelector("table")).toBeNull();
    within(row).getByText("Send offer");
    within(row).getByText("Jo Doe, +49 30 1234");
    within(row).getByRole("button", { name: "Log call" });
    expect(within(row).getByRole("link", { name: "Phone: +49 30 1234" }).getAttribute("href")).toBe(
      "tel:+49301234",
    );
  });

  test.each([1280, 390])("erased personal data reads as deleted at width %d", async (width) => {
    const hint = {
      detailField: "contact",
      reasonField: "reason",
      reasonOpenField: "open",
    } as const;
    showList(
      [
        { field: "company", hint },
        "owner",
        { field: "stage", display: "badge", badgeDetailField: "stageBy" },
        { field: "phone", label: "Phone", renderer: { format: "phone" } as const },
      ],
      [
        {
          id: "c1",
          company: PII_ERASED_SENTINEL,
          contact: PII_ERASED_SENTINEL,
          reason: PII_ERASED_SENTINEL,
          open: true,
          stage: "Won",
          stageBy: PII_ERASED_SENTINEL,
          owner: PII_ERASED_SENTINEL,
          phone: PII_ERASED_SENTINEL,
        },
      ],
      { showHeader: false },
      { width },
    );
    await screen.findByText("Won");
    expect(document.body.textContent).not.toContain(PII_ERASED_SENTINEL);
    // The reason stays behind its button on a phone.
    expect(document.body.textContent?.match(/deleted/gi)).toHaveLength(width === 390 ? 5 : 6);
  });

  test("on a phone a row action shown as text stays text, not a button", async () => {
    const state = {
      kind: "drawer" as const,
      id: "done",
      label: "Called",
      screen: "log-call",
      display: "text" as const,
    };
    showList(
      columns,
      [{ id: "c1", name: "Ada" }],
      { showHeader: false, rowActions: [state] },
      { screens: [callDrawer], width: 390 },
    );
    await screen.findByText("Called");
    expect(screen.queryByRole("button", { name: "Called" })).toBeNull();
  });

  test("after a reload only the panel that opened the drawer reopens it", async () => {
    const mailForm = {
      id: "write",
      type: "actionForm",
      handler: "demo:write:write",
      fields: { to: { type: "text" }, subject: { type: "text" }, body: { type: "longText" } },
      mailto: { to: "to", subject: "subject", body: "body" },
      layout: { sections: [{ fields: ["to", "subject", "body"] }] },
    } as ScreenDefinition;
    const extra = {
      rowActions: [{ kind: "drawer" as const, id: "write", label: "Write", screen: "write" }],
    };
    const show = () =>
      showDashboard(
        [list("open", ["name"], extra), list("late", ["name"], extra)],
        { open: { rows: [{ id: "a", name: "Ada" }] }, late: { rows: [{ id: "b", name: "Bo" }] } },
        {
          screens: [mailForm],
          user: { id: "u1", email: "u1@example.org", displayName: "u1" },
          frame: (view) => (
            <DraftStorageProvider value={createBrowserDraftStorage()}>{view}</DraftStorageProvider>
          ),
        },
      );
    const first = show();
    await screen.findByText("Bo");
    await click(screen.getAllByRole("button", { name: "Write" })[0] as HTMLElement);
    await screen.findByTestId("field-subject");
    typeInto("subject", "Hello");
    first.unmount();

    show();
    await screen.findAllByTestId("field-subject");
    expect(screen.getAllByTestId("field-subject")).toHaveLength(1);
    sessionStorage.clear();
  });

  test("a due column joins the text of the column before it", async () => {
    showList(["name", { field: "next", display: "due" }], [{ name: "Ada", next: "2000-01-03" }]);
    await screen.findByText("Ada");
    expect(screen.getByRole("row", { name: /Ada/ }).querySelectorAll("td")).toHaveLength(1);
  });

  test("a collapsed panel names its count and opens from the keyboard", async () => {
    showList(["name"], [{ name: "Ada" }, { name: "Bo" }], { collapsedByDefault: true });
    const toggle = await screen.findByRole("button", { name: /: 2/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Ada")).toBeNull();
    toggle.focus();
    await userEvent.setup().keyboard("{Enter}");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    screen.getByText("Ada");
  });
});

describe("panels that must not hide their state", () => {
  test("a collapsed panel without rows still names its count", async () => {
    showList(["name"], [], { collapsedByDefault: true });
    await screen.findByRole("button", { name: /: 0/ });
  });

  test("a collapsed panel whose query fails shows the failure instead of a closed heading", async () => {
    const error = {
      code: "handler_failed",
      httpStatus: 500,
      i18nKey: "errors.internal",
      message: "Query broke",
    };
    showDashboard(
      list("open", ["name"], { collapsedByDefault: true }),
      { open: () => ({ isSuccess: false, error }) },
      { locale: "en" },
    );
    expect((await screen.findByRole("alert")).textContent).toContain("Try again");
  });

  test("a date column reads the current day as a word", async () => {
    setSystemTime(new Date("2027-03-10T12:00:00Z"));
    try {
      const due = { field: "due", renderer: { format: "date" } as const };
      showList(["name", due], [{ name: "Ada", due: "2027-03-10" }]);
      expect((await screen.findByText("today")).textContent).toBe("today");
    } finally {
      setSystemTime();
    }
  });

  test("on a phone the narrow detail field replaces the detail field in the contact line", async () => {
    const hint = {
      detailField: "contact",
      narrowDetailField: "contactShort",
      plainSentence: true,
    } as const;
    showList(
      [{ field: "company", hint }, "step"],
      [{ id: "c1", company: "Acme", contact: "Jo Doe, Sales", contactShort: "Jo", step: "Call" }],
      { showHeader: false },
      { width: 390 },
    );
    const row = (await screen.findByText("Acme")).closest("li") as HTMLElement;
    within(row).getByText("Jo");
    expect(within(row).queryByText("Jo Doe, Sales")).toBeNull();
  });

  test.each([
    ["is a column of its own", "contactShort", "Jo"],
    ["is empty in the row", undefined, ""],
  ])(
    "on a phone the contact line keeps the detail field when the narrow one %s",
    async (_case, column, contactShort) => {
      const hint = {
        detailField: "contact",
        narrowDetailField: "contactShort",
        plainSentence: true,
      } as const;
      showList(
        [{ field: "company", hint }, "step", ...(column === undefined ? [] : [column])],
        [{ id: "c1", company: "Acme", contact: "Jo Doe, Sales", contactShort, step: "Call" }],
        { showHeader: false },
        { width: 390 },
      );
      const row = (await screen.findByText("Acme")).closest("li") as HTMLElement;
      within(row).getByText("Jo Doe, Sales");
      if (contactShort !== "") expect(within(row).getAllByText(contactShort)).toHaveLength(1);
    },
  );
});
