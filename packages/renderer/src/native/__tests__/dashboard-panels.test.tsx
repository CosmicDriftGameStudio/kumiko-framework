import { describe, expect, test } from "bun:test";
import { act } from "@testing-library/react";
import { fireEvent, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import {
  absent,
  found,
  listPanel,
  NARROW,
  openDashboard,
  type Panel,
  paragraph,
  shows,
  statOf,
  textOf,
  textPanel,
  WIDE,
} from "./_dashboard-stage.tsx";
import { restoreWindowSizeAfterEach, setWindowSize } from "./native-test-utils.tsx";

const { panelCellText } = await import("../dashboard-cells.ts");

restoreWindowSizeAfterEach();

describe("text panel with a query", () => {
  const tips: Panel = { ...textPanel("tips", paragraph("Declared tip")), query: "ops:query:tips" };

  test("draws the blocks the query answers instead of the declared ones", async () => {
    const blocks = [
      { kind: "heading", text: "Fresh" },
      paragraph("Queried tip"),
      { kind: "paragraph" },
      { kind: "unknown", text: "dropped" },
    ];
    openDashboard([tips], { answers: { tips: { blocks } } });
    await shows("dashboard-panel-tips", "Queried tip");
    const text = textOf("dashboard-panel-tips");
    expect(text).toContain("Fresh");
    expect(text).not.toContain("Declared tip");
    expect(text).not.toContain("dropped");
  });

  test.each<[string, Record<string, unknown>]>([
    ["answers no block", { tips: { blocks: [] } }],
    ["fails", {}],
  ])("keeps the declared blocks when the query %s", async (_name, answers) => {
    openDashboard([tips], { answers });
    await act(async () => {});
    expect(textOf("dashboard-panel-tips")).toContain("Declared tip");
  });
});

describe("screen panel", () => {
  const titles: Readonly<Record<string, string>> = { "screen:my-passkeys.title": "Passkeys" };
  test.each([
    ["its label", { label: "Profile" }, "ops:screen:profile", "Profile"],
    ["the screen's own title", {}, "auth-passkey:screen:my-passkeys", "Passkeys"],
    ["the screen id", {}, "ops:screen:no-title", "no-title"],
  ])("is a row titled by %s that opens the screen", (_name, label, target, title) => {
    const panel: Panel = { kind: "screen", id: "tile", screen: target, ...label };
    const page = openDashboard([panel], { translate: (key) => titles[key] ?? key });
    expect(textOf("dashboard-panel-tile")).toContain(title);
    fireEvent.click(screen.getByTestId("dashboard-panel-tile"));
    expect(page.openedScreens()).toEqual([{ screenId: target.split(":").at(-1) }]);
  });
});

describe("custom panel without a native component", () => {
  const react = { __component: "NotRegisteredHere" };

  test("draws nothing and reports the gap", () => {
    const { gaps } = openDashboard([{ kind: "custom", id: "entry", component: { react } }]);
    absent("dashboard-panel-entry");
    absent("placeholder-dashboard-custom");
    expect(gaps.names()).toContain("dashboard-custom");
  });

  test("shows the native hint as a note inside the page margin", () => {
    const component = { react, native: { hint: "demo.hint" } };
    openDashboard([{ kind: "custom", id: "entry", component }]);
    const margin = screen.getByText("demo.hint").parentElement;
    expect(margin === null ? "" : getComputedStyle(margin).paddingLeft).toBe("32px");
  });
});

describe("stat tiles", () => {
  async function showStats(count: number): Promise<void> {
    const ids = Array.from({ length: count }, (_, index) => `s${index}`);
    const answers = Object.fromEntries(ids.map((id, index) => [id, { count: 40 + index }]));
    const stats = ids.map((id) => statOf(id, `Label of ${id}`));
    openDashboard([{ kind: "stat-group", id: "tiles", stats }], { answers });
    await shows(`dashboard-stat-s${count - 1}`, `${39 + count}`);
  }

  test("the figure and the label both start at the left edge", async () => {
    await showStats(1);
    const figure = screen.getByText("40");
    expect(getComputedStyle(figure).textAlign).toBe("left");
    expect(getComputedStyle(figure.parentElement as Element).justifyContent).toBe("flex-start");
  });

  test("a tile alone in its row takes the whole width, paired tiles half", async () => {
    await showStats(3);
    const cells = screen
      .getByTestId("dashboard-stat-grid")
      .querySelectorAll<HTMLElement>(":scope > div");
    expect([...cells].map((cell) => cell.style.width)).toEqual(["50%", "50%", "100%"]);
  });
});

test("a list panel and a stat-group draw their symbol left of the heading", async () => {
  const stats = [statOf("n", "N")];
  openDashboard(
    [
      { ...listPanel("mails", ["subject"]), iconKey: "mail" },
      { kind: "stat-group", id: "kpis", label: "Figures", iconKey: "calendar", stats },
    ],
    { answers: { mails: { rows: [{ id: "1", subject: "Hi" }] }, n: { count: 1 } } },
  );
  await shows("dashboard-panel-mails", "Hi");
  expect(screen.getAllByTestId("group-heading-icon-row")).toHaveLength(2);
});

test.each([
  ["resolved", "Behoben"],
  ["done", "Erledigt"],
  ["parked", "parked"],
])("a status cell shows the option %s as %s", (status, text) => {
  const labels: Readonly<Record<string, string>> = {
    "ops:status:resolved": "Behoben",
    "ops:status:done": "Erledigt",
  };
  const renderer = { format: "enumOption", keyPrefix: "ops:status:" } as const;
  const column = { field: "status", renderer };
  expect(panelCellText(column, { status }, "de", (key) => labels[key] ?? key)).toBe(text);
});

describe("list panel row like the web card", () => {
  const ROW = "dashboard-panel-cases-row-0";
  const ACTION = `${ROW}-action-open`;
  const cases = listPanel("cases", [
    { field: "urgency", display: "badge", badgeToneField: "urgencyTone" },
    { field: "matter", cardTitle: true },
    { field: "note" },
    { field: "open", display: "button", linkScreenField: "openScreen" },
  ]);
  const openCase = { matter: "Leaking roof", open: "Open case", openScreen: "ops:screen:case" };
  const toCase = [{ screenId: "case" }];

  async function showRow(panel: Panel, ...rows: object[]) {
    const page = openDashboard([panel], { answers: { cases: { rows } } });
    return { ...page, row: await found(ROW) };
  }

  test("the cardTitle column is the heading, shown once, the badge carries its text", async () => {
    const urgent = { urgency: "Urgent", urgencyTone: "bad" };
    const { row } = await showRow(cases, { ...urgent, matter: "Leaking roof", note: "Unit 4" });
    expect(row.textContent?.split("Leaking roof")).toHaveLength(2);
    expect(textOf(`${ROW}-badge-urgency`)).toBe("Urgent");
    expect(row.textContent).toContain("Unit 4");
  });

  test("a button column is a tappable action that opens the screen the row names", async () => {
    const { openedScreens } = await showRow(cases, openCase);
    expect(textOf(ACTION)).toBe("Open case");
    fireEvent.click(screen.getByTestId(ACTION));
    expect(openedScreens()).toEqual(toCase);
  });

  test("a button without a target screen is left out", async () => {
    await showRow(cases, { matter: "Leaking roof", open: "Open case" });
    expect(screen.queryByTestId(ACTION)).toBeNull();
  });

  test("a data column whose link cannot be resolved keeps its text in the row", async () => {
    const contact = { field: "contact", linkScreenField: "contactScreen" };
    const panel = listPanel("cases", [{ field: "name", cardTitle: true }, contact]);
    const { row } = await showRow(panel, { name: "Acme", contact: "Ada Lovelace" });
    expect(row.textContent).toContain("Ada Lovelace");
    absent(`${ROW}-action-contact`);
  });

  test("a linked cardTitle column opens its screen when the panel has no rowLink", async () => {
    const name = { field: "name", cardTitle: true, linkScreenField: "nameScreen" } as const;
    const customer = { name: "Acme", nameScreen: "ops:screen:case" };
    const { row, openedScreens } = await showRow(listPanel("cases", [name]), customer);
    fireEvent.click(row);
    expect(openedScreens()).toEqual(toCase);
  });

  test("with a rowLink the actions sit beside the tappable row, not inside it", async () => {
    const linked = { ...cases, rowLink: { screenField: "rowScreen" } };
    const linkedCase = { ...openCase, rowScreen: "ops:screen:other" };
    const { row, openedScreens } = await showRow(linked, linkedCase);
    const action = screen.getByTestId(ACTION);
    expect(row.contains(action)).toBe(false);
    fireEvent.click(action);
    expect(openedScreens()).toEqual(toCase);
  });

  const hint = { detailField: "due", narrowDetailField: "dueShort" };
  const tasks: Panel = {
    ...listPanel("cases", [{ field: "sentence", hint }]),
    narrow: { limit: 1, titleField: "short" },
  };
  const first = { sentence: "A long sentence", short: "Short", due: "in 2 days", dueShort: "2 d" };
  const second = { sentence: "Second", short: "Second short", due: "today", dueShort: "0 d" };

  test("a phone shows the short title and detail and caps the rows", async () => {
    setWindowSize(NARROW);
    const { row } = await showRow(tasks, first, second);
    expect(row.textContent).toContain("Short");
    expect(row.textContent).not.toContain("A long sentence");
    expect(row.textContent).toContain("2 d");
    absent("dashboard-panel-cases-row-1");
  });

  test("a tablet shows every row with the full title and detail", async () => {
    setWindowSize(WIDE);
    const { row } = await showRow(tasks, first, second);
    expect(row.textContent).toContain("A long sentence");
    expect(row.textContent).toContain("in 2 days");
    screen.getByTestId("dashboard-panel-cases-row-1");
  });
});

describe("screen rows and access", () => {
  const screenRow = (
    id: string,
    collapsed: { actionLabel?: string; wayLabel?: string },
  ): Panel => ({
    kind: "screen",
    id,
    screen: `ops:screen:${id}`,
    label: id,
    collapsed: { row: "people", ...collapsed },
  });
  const opened = (id: string, open: boolean) => ({
    id: `ops:screen:${id}`,
    type: "custom" as const,
    renderer: { react: { __component: "Page" } },
    access: open ? undefined : { roles: ["Admin"] },
  });
  const allowing = (ids: readonly string[]) => ({
    appFeatures: [
      {
        featureName: "ops",
        entities: {},
        screens: ["lead", "way"].map((id) => opened(id, ids.includes(id))),
      },
    ],
  });
  const panels = [screenRow("lead", { actionLabel: "add" }), screenRow("way", { wayLabel: "w" })];

  test.each(["lead", "way"])(
    "only the %s way is allowed: the row opens it directly",
    async (id) => {
      const stage = openDashboard(panels, { providers: allowing([id]) });
      fireEvent.click(await found("dashboard-panel-lead"));
      expect(stage.openedScreens()).toEqual([{ screenId: id }]);
    },
  );

  test("no way is allowed: the card around the hidden rows takes no room", async () => {
    const observer = window.ResizeObserver.prototype;
    const original = observer.observe;
    observer.observe = function observe(target: Element): void {
      original.call(this, target);
      const onLayout = Reflect.get(target, "__reactLayoutHandler");
      if (
        typeof onLayout === "function" &&
        target.getAttribute("data-testid") === "dashboard-screen-rows"
      )
        onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 0 } } });
    };
    try {
      openDashboard(panels, { providers: allowing([]) });
      const card = (await found("dashboard-screen-rows")).parentElement;
      if (card === null) throw new Error("the rows have no card");
      await waitFor(() => expect(getComputedStyle(card).marginTop).toBe("0px"));
      expect(getComputedStyle(card).borderTopWidth).toBe("0px");
      absent("dashboard-panel-lead");
    } finally {
      observer.observe = original;
    }
  });
});
