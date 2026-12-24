// Single values of a dashboard: stat, stat-group, feed, progress-list and custom panels.
import { describe, expect, test } from "bun:test";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { ExtensionSectionProps } from "../../index.ts";
import {
  type DashboardSetup,
  dayPoints,
  feed,
  findPanel,
  list,
  noPanel,
  type PanelOf,
  PHONE,
  panel,
  progressList,
  resetBrowserAfterEach,
  showDashboard,
  stat,
  statGroup,
} from "./_dashboard-stage.tsx";
import { type Answer, click, screen, waitFor, within } from "./test-utils.tsx";

resetBrowserAfterEach();

const DESKTOP = 1280;
const classesOf = (element: Element) => element.className.split(" ");

function KpiIcon(): ReactNode {
  return <svg data-testid="kpi-icon" aria-hidden="true" />;
}
const Echo = ({ screenId, filterParams }: ExtensionSectionProps): ReactNode => (
  <div data-testid="custom-echo">{`${screenId}:${filterParams?.["region"] ?? "none"}`}</div>
);
const kpiIcon = { react: { __component: "kpi-icon" } };

const taskList = (extra: object = {}): ScreenDefinition => ({
  id: "task-list",
  type: "projectionList",
  query: "demo:query:task:list",
  columns: ["name"],
  ...extra,
});
/** Only an Admin opens this screen, the test user is none. */
const secretScreen: ScreenDefinition = {
  id: "secret",
  type: "custom",
  renderer: { react: "Secret" },
  access: { roles: ["Admin"] },
};
const locked = stat("locked", { query: "demo:query:open", navigate: { screen: "secret" } });

describe("stat", () => {
  const volume = stat("volume", { toneField: "tone", sparklineField: "points" });
  const eur = { kind: "currency", currency: "EUR" } as const;

  test("numbers follow the locale (de: 3.140), the sparkline renders", async () => {
    const data = { value: 3140, tone: "negative", points: dayPoints([1, 4, 2, 5]) };
    showDashboard(volume, { volume: data }, { locale: "de" });
    await screen.findByText("3.140");
    expect(panel("volume").querySelector("svg path")).not.toBeNull();
    expect(panel("volume").querySelector(".text-status-bad")).not.toBeNull();
  });

  test('toneField "ok" colors the value status green', async () => {
    showDashboard(volume, { volume: { value: "1.200", tone: "ok", points: dayPoints([1, 2]) } });
    await screen.findByText("1.200");
    expect(panel("volume").querySelector(".text-status-ok")).not.toBeNull();
    expect(panel("volume").querySelector(".text-primary")).toBeNull();
  });

  test.each<[string, unknown, Partial<PanelOf<"stat">>, string]>([
    ["at most one fraction digit", 2.54159, {}, "2.5"],
    ["a string untouched", "99,98 %", {}, "99,98 %"],
    ["minor units as currency", 123456, { valueFormat: eur }, "€1,234.56"],
  ])("the value shows %s", async (_name, value, extra, shown) => {
    showDashboard(stat("ratio", extra), { ratio: { value } }, { locale: "en" });
    await screen.findByText(shown);
  });

  test.each([
    [{ subToneField: "tone" }, "text-status-bad"],
    [{}, "text-muted-foreground"],
  ])("sub line with %p is drawn in %s", async (extra, color) => {
    const data = { value: "7", sub: "+12 %", tone: "negative" };
    showDashboard(stat("kpi", { subField: "sub", ...extra }), { kpi: data });
    expect((await screen.findByText("+12 %")).className).toContain(color);
  });

  test.each([
    ["a direction shows the chip", { deltaDirection: "down", deltaTone: "positive" }, ["↓23 %"]],
    ["no direction shows none", {}, []],
  ])("delta: %s", async (_name, extra, chips) => {
    const kpi = stat("kpi", {
      deltaField: "delta",
      deltaDirectionField: "deltaDirection",
      deltaToneField: "deltaTone",
    });
    showDashboard(kpi, { kpi: { value: "92.753 €", delta: "23 %", ...extra } });
    await screen.findByText("92.753 €");
    expect(screen.queryAllByText(/23 %/).map((chip) => chip.textContent)).toEqual(chips);
  });

  test("an icon draws a chip in the accent color, unregistered neither of them", async () => {
    const kpi = stat("kpi", { icon: kpiIcon, accentColor: "#123456" });
    const answers = { kpi: { value: "92.753 €" } };
    const registered = showDashboard(kpi, answers, { extensions: { "kpi-icon": KpiIcon } });
    await screen.findByTestId("kpi-icon");
    registered.unmount();

    showDashboard(kpi, answers);
    await screen.findByText("92.753 €");
    expect(screen.queryByTestId("kpi-icon")).toBeNull();
    expect(panel("kpi").querySelector('[style*="123456"]')).toBeNull();
  });

  test.each([
    [PHONE, 1, "1 answer", "Answers received"],
    [PHONE, 2, "2 answers", "Answers received"],
    [DESKTOP, 2, "Answers received", "2 answers"],
  ])("labelNarrow at width %d for %d reads %p", async (width, value, shown, hidden) => {
    const answers = stat("answers", { label: "Answers received", labelNarrow: "demo.answers" });
    const texts = { "demo.answers": { one: "{count} answer", other: "{count} answers" } };
    showDashboard(answers, { answers: { value } }, { width, texts });
    await screen.findByText(shown);
    expect(screen.queryByText(hidden)).toBeNull();
  });

  test("panels on one query share one request and each reads its own resultField", async () => {
    const statFrom = (valueField: string) =>
      stat(valueField, { query: "demo:query:today", resultField: "stats", valueField });
    const recent = list("recent", ["title"], {
      query: "demo:query:today",
      resultField: "recent",
    });
    const { asked } = showDashboard([statFrom("open"), statFrom("closed"), recent], {
      today: {
        stats: { open: 3, closed: 8 },
        recent: { rows: [{ title: "Printer broken" }], nextCursor: null, total: 1 },
      },
    });
    await screen.findByText("Printer broken");
    expect(panel("open").textContent).toContain("3");
    expect(panel("closed").textContent).toContain("8");
    expect(asked("today")).toHaveLength(1);
  });
});

describe("stat that navigates", () => {
  const params = { limit: 1, totalCount: true };
  const tile = (id: string, extra: object = {}) =>
    stat(id, {
      query: "demo:query:tasks",
      valueField: "total",
      params: { namedFilter: id, ...params },
      navigate: { screen: "task-list", namedFilter: id, ...extra },
    });
  const tasks = { rows: [], nextCursor: null, total: 4 };
  const hrefOf = async (id: string) =>
    decodeURIComponent(
      (await screen.findByTestId(`dashboard-panel-${id}-link`)).getAttribute("href") ?? "",
    );

  test("links to the filtered list and keeps the dashboard filter out of its payload", async () => {
    const options = [{ value: "t-2", label: "demo:t2" }];
    const filter = { id: "tenantId", label: "demo:tenant", kind: "select" as const, options };
    const board = { filter };
    const { asked } = showDashboard(tile("overdue"), { tasks }, { board, at: "?tenantId=t-2" });
    const href = await hrefOf("overdue");
    expect(href).toContain("task-list");
    expect(href).toContain("task-list.filter=overdue");
    expect(asked("tasks")[0]).toEqual({ namedFilter: "overdue", ...params });
    screen.getByText("4");

    await click(screen.getByTestId("dashboard-panel-overdue-link"));
    expect(window.location.pathname).toContain("task-list");
    expect(window.location.search).toContain("task-list.filter=overdue");
  });

  test("navigate.params join the link, the named filter wins over one of the params", async () => {
    const navigate = { params: { tab: "retry", "task-list.filter": "ignored" } };
    showDashboard(tile("failed", navigate), { tasks }, { screens: [taskList()] });
    const href = await hrefOf("failed");
    expect(href).toContain("tab=retry");
    expect(href).toContain("task-list.filter=failed");
    expect(href).not.toContain("ignored");
  });

  describe("on a named filter only an Auditor may use", () => {
    const access = { roles: ["Auditor"] };
    const screens = [taskList({ namedFilters: [{ id: "audit", label: "demo:audit", access }] })];

    test("is hidden and never queried for a user without the role", async () => {
      const { queries } = showDashboard(tile("audit"), { tasks }, { screens, roles: ["User"] });
      await screen.findByTestId("dashboard-board");
      expect(noPanel("audit")).toBe(true);
      expect(queries).toEqual([]);
    });

    test("is shown for a user with the role", async () => {
      showDashboard(tile("audit"), { tasks }, { screens, roles: ["Auditor"] });
      await screen.findByTestId("dashboard-panel-audit-link");
    });
  });

  test("is hidden when the user may not open its screen", async () => {
    showDashboard([locked, stat("open")], { open: { value: "7" } }, { screens: [secretScreen] });
    await findPanel("open");
    expect(noPanel("locked")).toBe(true);
  });
});

describe("stat-group", () => {
  const seven = { open: { value: "7" } };
  const strip = (extra: Partial<PanelOf<"stat-group">> = {}, stats = [stat("open")]) =>
    statGroup("counts", stats, { label: "demo:counts", layout: "strip", ...extra });

  test("without label it is a flat KPI strip with sparkline and no title", async () => {
    showDashboard(
      statGroup("kpis", [stat("sent", { sparklineField: "points" }), stat("failed")]),
      { sent: { value: 1200, points: dayPoints([1, 2, 3]) }, failed: { value: 7 } },
      { locale: "en" },
    );
    await screen.findByText("1,200");
    within(panel("kpis")).getByText("demo:sent");
    within(panel("kpis")).getByText("7");
    expect(panel("kpis").querySelector("svg path")).not.toBeNull();
    expect(screen.queryByRole("heading")).toBeNull();
  });

  test("without label each child keeps its icon and accent color", async () => {
    const debt = stat("debt", { icon: kpiIcon, accentColor: "#123456" });
    const extensions = { "kpi-icon": KpiIcon };
    showDashboard(statGroup("kpis", [debt]), { debt: { value: "90.000 €" } }, { extensions });
    const chip = (await screen.findByTestId("kpi-icon")).parentElement;
    expect(chip?.getAttribute("style") ?? "").toContain("#123456");
    within(panel("debt")).getByText("demo:debt");
  });

  test("with label it shows title, subtitle and its stats", async () => {
    const group = statGroup("net-worth", [stat("open")], {
      label: "demo:net-worth",
      subtitle: "demo:net-worth-sub",
    });
    showDashboard(group, { open: { value: "120.000 €" } });
    await screen.findByText("120.000 €");
    within(panel("net-worth")).getByText("demo:net-worth");
    within(panel("net-worth")).getByText("demo:net-worth-sub");
  });

  test("span half takes half the row, the default stays the full row", async () => {
    const half = strip({ id: "half", span: "half" });
    showDashboard([half, strip({ id: "wide" })], seven);
    await waitFor(() => expect(panel("half").parentElement?.className).toContain("lg:col-span-6"));
    expect(panel("wide").parentElement?.className).toContain("lg:col-span-12");
  });

  test.each<[string, Partial<PanelOf<"stat-group">>, number, string[]]>([
    ["one card", { label: "demo:cards" }, 1, ["auto-fit"]],
    ["three cards", { label: "demo:cards" }, 3, ["auto-fit"]],
    ["cards without label", { layout: "cards" }, 1, ["auto-fit"]],
    ["columns 3", { layout: "cards", columns: 3 }, 1, ["md:grid-cols-3", "grid-cols-1"]],
  ])("%s sit in a grid", async (_name, extra, count, classes) => {
    const stats = Array.from({ length: count }, (_, i) =>
      stat(`s${i}`, { query: "demo:query:open" }),
    );
    showDashboard(statGroup("cards", stats, extra), seven, { width: DESKTOP });
    expect(await screen.findAllByText("7")).toHaveLength(count);
    const grid = panel("cards").querySelector("section.grid")?.className;
    for (const name of classes) expect(grid).toContain(name);
    expect(panel("cards").querySelectorAll("h2")).toHaveLength(extra.label ? 1 : 0);
  });

  test("framed: false renders the cards without the panel frame", async () => {
    showDashboard(statGroup("plain", [stat("open")], { layout: "cards", framed: false }), seven);
    const cards = (await screen.findByText("7")).closest("section");
    expect(cards).not.toBeNull();
    expect(cards?.querySelector("h2")).toBeNull();
  });

  test.each([
    ["without frame below", { framed: false as const }, false],
    ["in the frame beside", {}, true],
  ])("the sub line sits %s the value", async (_name, extra, sameRow) => {
    const kpi = stat("open", { subField: "sub" });
    showDashboard(statGroup("cards", [kpi], { layout: "cards", ...extra }), {
      open: { value: "15", sub: "3 vs. October" },
    });
    const sub = await screen.findByText("3 vs. October");
    expect(sub.parentElement === screen.getByText("15").parentElement).toBe(sameRow);
  });

  test("a titled strip bundles its boxes on the left instead of spreading them", async () => {
    showDashboard(strip(), seven, { width: DESKTOP });
    const group = await findPanel("counts");
    const boxes = group.querySelector(".items-stretch");
    if (boxes === null) throw new Error("stat strip container missing");
    expect(classesOf(boxes)).toContain("gap-3");
    for (const spread of ["grow", "flex-1", "justify-between", "sm:grow", "sm:flex-1"]) {
      expect(classesOf(boxes)).not.toContain(spread);
      expect(classesOf(group)).not.toContain(spread);
    }
    expect(boxes.children.length).toBeGreaterThan(0);
    for (const box of boxes.children) {
      expect(classesOf(box)).not.toContain("sm:flex-1");
      expect(classesOf(box)).not.toContain("flex-1");
    }
  });

  test("a tile the user may not open leaves no empty cell in the strip", async () => {
    showDashboard(strip({}, [locked, stat("open")]), seven, { screens: [secretScreen] });
    const group = await findPanel("counts");
    await within(group).findByText("demo:open");
    expect(within(group).queryByText("demo:locked")).toBeNull();
    expect(group.querySelectorAll(".items-stretch > div")).toHaveLength(1);
    expect(group.style.getPropertyValue("--stat-count")).toBe("1");
  });

  test("on a phone the group link covers all but the tile with its own link", async () => {
    const late = stat("late", { navigate: { screen: "jobs" } });
    const link = { label: "demo:open-jobs", screen: "jobs" };
    showDashboard(strip({ link }, [late, stat("open")]), seven);
    const groupLink = await screen.findByTestId("dashboard-stat-group-link");
    expect(groupLink.textContent).toContain("demo:open-jobs");
    expect(groupLink.className).toContain("max-sm:after:absolute");
    const raised = panel("counts").querySelectorAll(".max-sm\\:z-10");
    expect(raised).toHaveLength(1);
    expect(raised[0]?.textContent).toContain("demo:late");
    expect(raised[0]?.textContent).not.toContain("demo:open");
  });

  test("narrow.tone tints the titled strip", async () => {
    showDashboard(strip({ narrow: { tone: "accent" } }), seven, { width: PHONE });
    await screen.findByText("demo:counts");
    const tinted = () => document.body.querySelector("[data-narrow-tone]");
    await waitFor(() => expect(tinted()?.getAttribute("data-narrow-tone")).toBe("accent"));
  });

  test.each([
    ["demo.answers", 1, "1 answer", "1 answer"],
    ["demo.answers", 3, "3 answers", "3 answers"],
    ["demo.plain", 4, "demo.plain", "4 demo.plain"],
  ])("narrowLabel %s for %d states the number once", async (narrowLabel, value, label, cell) => {
    const texts = { "demo.answers": { one: "{count} answer", other: "{count} answers" } };
    const open = stat("open", { label: "Answers received", narrowLabel });
    showDashboard(strip({}, [open]), { open: { value } }, { width: PHONE, texts });
    await screen.findByText(label);
    expect(panel("open").textContent?.trim()).toBe(cell);
  });

  test.each([
    [PHONE, true],
    [DESKTOP, false],
  ])("hideOnNarrow at width %d leaves the child out: %p", async (width, hidden) => {
    const done = stat("done", { query: "demo:query:open", hideOnNarrow: true });
    showDashboard(strip({}, [stat("open"), done]), seven, { width });
    await findPanel("open");
    expect(noPanel("done")).toBe(hidden);
  });
});

describe("feed", () => {
  test("rows show primary and trailing text", async () => {
    const rows = [{ primary: "Zinsanpassung", trailing: "Aug 2026" }];
    showDashboard(feed("dates"), { dates: { rows } });
    await screen.findByText("Zinsanpassung");
    screen.getByText("Aug 2026");
  });

  test.each([
    ["the number of rows", {}, "2"],
    ["the query's total over it", { total: 7 }, "7"],
  ])("showTotal shows %s in the panel head", async (_name, extra, shown) => {
    const dates = feed("dates", { showTotal: { text: "demo:count" } });
    const data = { rows: [{ primary: "A" }, { primary: "B" }], ...extra };
    showDashboard(dates, { dates: data }, { texts: { "demo:count": "{total}" } });
    expect((await screen.findByText(shown)).getAttribute("data-slot")).toBe("panel-subtitle");
  });
});

describe("progress-list", () => {
  const quota = (extra?: Partial<PanelOf<"progress-list">>) => progressList("quota", extra);
  const showRows = (...rows: readonly object[]) =>
    showDashboard(quota(), { quota: { rows } }, { locale: "en" });
  const bar = () => screen.getByRole("progressbar");
  const fill = () => bar().firstElementChild;

  test("a row shows label, value and its fraction as a bar", async () => {
    showRows({ label: "Baudarlehen", value: "42.000 € offen", fraction: 0.71 });
    await screen.findByText("Baudarlehen");
    screen.getByText("42.000 € offen");
    expect(bar().getAttribute("aria-valuenow")).toBe("71");
  });

  test.each([
    ["used / limit", { used: 1234, limit: 5000 }, "1,234 / 5,000", "24.68%", false],
    ["used = limit", { used: 5, limit: 5 }, "5 / 5", "100%", true],
    ["limit 0", { used: 0, limit: 0 }, "0 / 0", "100%", true],
    ["fraction 1", { value: "42.000 €", fraction: 1 }, "42.000 €", "100%", false],
    ["used without limit", { value: "x", fraction: 0.5, used: 3 }, "x", "50%", false],
  ])("%s: %p reads %p, fills %s, critical: %p", async (_name, row, shown, width, critical) => {
    showRows({ label: "Users", ...row });
    const value = await screen.findByText(shown);
    expect(value.className.includes("text-status-critical")).toBe(critical);
    expect(fill()?.getAttribute("style")).toContain(`width: ${width}`);
    expect(fill()?.className.includes("bg-status-critical")).toBe(critical);
  });

  test("limit null shows unlimited and renders no bar", async () => {
    showRows({ label: "Users", used: 12, limit: null });
    await screen.findByText("12 / unlimited");
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  test("an explicit tone wins over the automatic one", async () => {
    showRows(
      { label: "A", used: 9, limit: 5, tone: "default" },
      { label: "B", used: 1, limit: 5, tone: "danger" },
    );
    const exhausted = await screen.findByText("9 / 5");
    expect(exhausted.className).not.toContain("text-status-critical");
    expect(screen.getByText("1 / 5").className).toContain("text-status-critical");
  });

  const answer = {
    period: "November",
    rows: [{ label: "Offers", value: "3", fraction: 0.3 }],
  };

  test("subtitleField shows the answer field muted in the head", async () => {
    showDashboard(quota({ subtitleField: "period" }), { quota: answer });
    const period = await screen.findByText("November");
    expect(period.getAttribute("data-slot")).toBe("panel-subtitle");
    expect(period.closest("header")).not.toBeNull();
    expect(period.className).toContain("text-muted-foreground");
  });

  test("the title takes its labelParams from fields of the answer", async () => {
    const titled = quota({ label: "demo.quota", labelParams: { month: "period" } });
    showDashboard(titled, { quota: answer }, { texts: { "demo.quota": "Quota {month}" } });
    await screen.findByText("Quota November");
  });
});

describe("texts from the server as i18n object", () => {
  const texts = {
    "demo.price": "Price {amount} since {since}",
    "demo.years": { one: "{count} year", other: "{count} years" },
    "demo.months": { one: "{count} month", other: "{count} months" },
    "demo.duration": "{years} {months}",
    "demo.stat": "{count} open",
    "demo.row": "Task {name}",
    "demo.paid": "{pct} % paid off",
  };
  const i18n = (key: string, i18nParams: object) => ({ i18nKey: `demo.${key}`, i18nParams });
  const duration = i18n("duration", {
    years: i18n("years", { count: 1 }),
    months: i18n("months", { count: 3 }),
  });
  const price = i18n("price", {
    amount: { kind: "money", amountMinor: 123456, currency: "EUR" },
    since: { kind: "date", atMs: Date.UTC(2026, 0, 15, 12) },
  });
  const progressRow = {
    label: i18n("row", { name: "A" }),
    value: duration,
    fraction: 0.4,
    sub: i18n("paid", { pct: 40 }),
  };

  test.each<[string, Parameters<typeof showDashboard>[0], Answer, string[]]>([
    [
      "a stat's plain value and sub line with params",
      stat("main", { subField: "sub" }),
      { value: "99 %", sub: i18n("stat", { count: 4 }) },
      ["99 %", "4 open"],
    ],
    ["a stat value", stat("main"), { value: duration }, ["1 year 3 months"]],
    [
      "feed rows with nested plurals, money and date",
      feed("main"),
      { rows: [{ primary: price, trailing: duration }, { primary: "Plain row" }] },
      ["Price €1,234.56 since Jan 15, 2026", "1 year 3 months", "Plain row"],
    ],
    [
      "progress label, value and sub line",
      progressList("main"),
      { rows: [progressRow] },
      ["Task A", "1 year 3 months", "40 % paid off"],
    ],
    [
      "an unknown object as a placeholder",
      feed("main"),
      { rows: [{ primary: { nonsense: true } }] },
      ["—"],
    ],
  ])("%s", async (_name, definition, main, shown) => {
    showDashboard(definition, { main }, { texts, locale: "en" });
    for (const label of shown) await screen.findByText(label);
  });
});

describe("custom panel", () => {
  const custom: PanelOf<"custom"> = {
    kind: "custom",
    id: "custom",
    component: { react: { __component: "echo" } },
  };
  const filter = { id: "region", label: "demo:region", kind: "select" as const, options: [] };
  const setup: DashboardSetup = { board: { filter }, extensions: { echo: Echo } };

  test.each<[string, PanelOf<"custom">, string, string]>([
    ["the screen id", custom, "", "board:none"],
    [
      "params, which win over the filter",
      { ...custom, params: { region: "eu" } },
      "?region=us",
      "board:eu",
    ],
  ])("hands its component %s", async (_name, definition, at, echoed) => {
    showDashboard(definition, {}, { ...setup, at });
    expect((await screen.findByTestId("custom-echo")).textContent).toBe(echoed);
  });

  test("an unregistered component renders nothing and does not throw", async () => {
    showDashboard([custom, stat("kpi")]);
    await findPanel("kpi");
    expect(screen.queryByTestId("custom-echo")).toBeNull();
  });
});
