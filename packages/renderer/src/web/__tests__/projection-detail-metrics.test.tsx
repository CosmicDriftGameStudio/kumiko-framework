// Metric tiles of the record header: look, visibility, jump target and phone order.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { MetricNavigate } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  createStaticLocaleResolver,
  type FeatureSchema,
  kumikoDefaultTranslations,
  LocaleProvider,
} from "../../index.ts";
import {
  type DetailOverrides,
  detailScreen,
  mountDetail,
  ORDER_ID,
  order,
  part,
  queryPart,
  type Row,
  twoTabs,
} from "./_projection-detail-stage.tsx";
import {
  cardOf,
  click,
  inShell,
  isHiddenOnPhone,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  withPageHeader,
} from "./test-utils.tsx";

type Metric = NonNullable<DetailOverrides["metrics"]>[number];

const totalMetric = { field: "total", label: "orders.metric.total" };
const overdueMetric = { field: "overdueDays", label: "orders.metric.overdue" };
const toneByRecord: Metric = { ...overdueMetric, tone: "ok", toneField: "tone", icon: "clock" };

const chipOf = (field: string) => part(`metric-${field}`).querySelector("svg")?.parentElement;
const isClickable = (field: string) => part(`metric-${field}`).closest("button") !== null;

describe("tile", () => {
  test("each metric is a card with label, value and a toned icon chip", async () => {
    await mountDetail({
      metrics: [
        { ...totalMetric, tone: "ok", icon: "check-circle" },
        { ...overdueMetric, tone: "negative", icon: "x-circle" },
      ],
      fieldLabels: { total: totalMetric.label, overdueDays: overdueMetric.label },
    });

    expect(part("metric-total").textContent).toContain("orders.metric.total");
    expect(part("metric-total").textContent).toContain("120");
    expect(part("metric-overdueDays").textContent).toContain("3");
    expect(part("metric-total").dataset["slot"]).toBe("card");
    expect(part("metric-total").closest("dl")).toBeNull();
    expect(chipOf("total")?.className).toContain("text-status-ok");
    expect(chipOf("overdueDays")?.className).toContain("text-status-bad");
  });

  test.each<[string, Metric, Row, string, string]>([
    [
      "a zero value keeps the neutral tone instead of the alarm color",
      { ...overdueMetric, tone: "negative", icon: "x-circle" },
      { overdueDays: 0 },
      "bg-muted",
      "text-status-bad",
    ],
    [
      "a valid toneField value paints the tile, also at value 0",
      toneByRecord,
      { overdueDays: 0, tone: "bad" },
      "text-status-bad",
      "text-status-ok",
    ],
    [
      "an unknown toneField value falls back to the static tone",
      toneByRecord,
      { overdueDays: 3, tone: "purple" },
      "text-status-ok",
      "text-status-bad",
    ],
  ])("%s", async (_name, metric, record, expected, excluded) => {
    await mountDetail({ metrics: [metric] }, { record });
    expect(chipOf("overdueDays")?.className).toContain(expected);
    expect(chipOf("overdueDays")?.className).not.toContain(excluded);
  });

  test.each<[string, Partial<Metric>, string]>([
    ["subField renders its value under the metric", { subField: "note" }, "2 payments"],
    ["labelField replaces the static label", { labelField: "period" }, "Rent from 01.12."],
  ])("%s", async (_name, option, expected) => {
    const record = { ...order, note: "2 payments", period: "Rent from 01.12." };
    await mountDetail({ metrics: [{ ...totalMetric, ...option }] }, { record });
    expect(part("metric-total").textContent).toContain(expected);
  });

  describe("relativeTime", () => {
    const now = Date.parse("2026-11-07T12:00:00Z");
    const realNow = Date.now;
    beforeEach(() => {
      Date.now = () => now;
    });
    afterEach(() => {
      Date.now = realNow;
    });

    test("follows the UI locale, not the browser's", async () => {
      const received = now - 42 * 60_000;
      await mountDetail(
        {
          metrics: [
            { field: "long", label: "L", format: { format: "relativeTime", style: "long" } },
            { field: "short", label: "S", format: { format: "relativeTime", style: "short" } },
          ],
        },
        {
          record: { long: received, short: received },
          frame: (view) => (
            <LocaleProvider
              resolver={createStaticLocaleResolver({ locale: "de" })}
              fallbackBundles={[kumikoDefaultTranslations]}
            >
              {view}
            </LocaleProvider>
          ),
        },
      );
      expect(part("metric-long").textContent).toContain("vor 42 Minuten");
      expect(part("metric-short").textContent).toContain("vor 42 Min.");
    });
  });
});

describe("visibility", () => {
  const historyOnly = { ...overdueMetric, showOnTabs: ["history"] };

  test.each<[string, Metric, DetailOverrides, string | undefined, boolean]>([
    ["showOnTabs shows a metric on its tab", historyOnly, { tabs: true }, "history", true],
    ["showOnTabs hides it on another tab", historyOnly, { tabs: true }, "overview", false],
    ["showOnTabs hides it while no tab is active", historyOnly, {}, undefined, false],
    [
      "visibleWhen shows it while the condition holds",
      { ...overdueMetric, visibleWhen: { field: "state", eq: "active" } },
      {},
      undefined,
      true,
    ],
    [
      "visibleWhen hides it while the condition fails",
      { ...overdueMetric, visibleWhen: { field: "state", eq: "done" } },
      {},
      undefined,
      false,
    ],
  ])("%s", async (_name, metric, layout, tab, visible) => {
    await mountDetail({ metrics: [totalMetric, metric], sections: twoTabs, ...layout }, { tab });
    part("metric-total");
    expect(queryPart("metric-overdueDays") !== null).toBe(visible);
  });
});

describe("mobileSummary", () => {
  const page: DetailOverrides = {
    header: { title: "customer", subtitle: "address" },
    metrics: [totalMetric],
  };
  const setup = { record: { ...order, line: "Short phone line" }, frame: withPageHeader };

  test("adds one summary line, keeps the metrics once and hides the subtitle", async () => {
    await mountDetail({ ...page, mobileSummary: "line" }, setup);
    expect(screen.getAllByText("Short phone line")).toHaveLength(1);
    expect(screen.getAllByText("120")).toHaveLength(1);
    expect(isHiddenOnPhone(part("subtitle"))).toBe(true);
  });

  test("without it the subtitle stays on the phone", async () => {
    await mountDetail(page, setup);
    expect(isHiddenOnPhone(part("subtitle"))).toBe(false);
  });
});

describe("navigate", () => {
  const toEntity: MetricNavigate = { entity: "customer", entityId: "customerId" };
  const entityJump = [{ entity: "customer", id: "c-9" }];

  test.each<[string, MetricNavigate, unknown[], unknown[]]>([
    [
      "an entity target opens the resolved id and applies the params",
      { ...toEntity, params: { pick: ["address"] } },
      entityJump,
      [{ address: "12 Canal St" }],
    ],
    ["a tab alone stays on the record", { tab: "history" }, [], [{ tab: "history" }]],
    [
      "screen plus tab opens the screen and sets the tab",
      { screen: "customer-detail", tab: "history" },
      [{ screenId: "customer-detail" }],
      [{ tab: "history", returnTo: `order-detail/${ORDER_ID}` }],
    ],
  ])("%s", async (_name, navigate, navigated, searched) => {
    const page = await mountDetail({ metrics: [{ ...totalMetric, navigate }] });
    expect(part("metric-total").textContent).toContain("orders.metric.total");
    await click(part("metric-total"));
    expect(page.navigated).toEqual(navigated);
    expect(page.searched).toEqual(searched);
  });

  test("an entity target is clickable only when the record holds the id, a tab always", async () => {
    await mountDetail(
      {
        metrics: [
          { ...totalMetric, navigate: { tab: "history" } },
          { ...overdueMetric, navigate: { entity: "owner", entityId: "ownerId" } },
          { field: "name", label: "Name", navigate: toEntity },
        ],
      },
      { record: { ...order, ownerId: "" } },
    );
    expect(["total", "overdueDays", "name"].map(isClickable)).toEqual([true, false, true]);
  });

  // The metric has no access rule of its own: the jump is offered exactly when the target
  // screen's `access` lets the user open it (UX half; the server still rejects the query).
  describe("access gate", () => {
    const target = {
      ...detailScreen({ id: "customer-detail", query: "shop:query:customer:detail" }),
      detailFor: "customer",
      access: { roles: ["ledger"] },
    };
    const app: readonly FeatureSchema[] = [
      { featureName: "customers", entities: {}, screens: [target] },
    ];
    const toScreen: MetricNavigate = { screen: "customer-detail" };
    const screenJump = [{ screenId: "customer-detail" }];

    test.each<[string, MetricNavigate, string, readonly FeatureSchema[], unknown[]]>([
      ["an allowed role keeps the screen jump", toScreen, "ledger", app, screenJump],
      ["a denied role loses the screen jump", toScreen, "property", app, []],
      ["an allowed role keeps the detailFor jump", toEntity, "ledger", app, entityJump],
      ["a denied role loses the detailFor jump", toEntity, "property", app, []],
      ["an unknown screen is not clickable", { screen: "no-such-screen" }, "ledger", app, []],
      ["without a screen registry every jump stays", toScreen, "property", [], screenJump],
    ])("%s", async (_name, navigate, role, appFeatures, expected) => {
      const metrics = [{ ...totalMetric, navigate }];
      const { navigated } = await mountDetail({ metrics }, { appFeatures, roles: [role] });
      await click(part("metric-total"));
      expect(navigated).toEqual(expected);
    });

    test("a tab stays on the record and is never role-gated", async () => {
      const metrics = [{ ...totalMetric, navigate: { tab: "history" } }];
      const page = await mountDetail({ metrics }, { appFeatures: app, roles: ["property"] });
      await click(part("metric-total"));
      expect(page.navigated).toStrictEqual([]);
      expect(page.searched).toContainEqual({ tab: "history" });
    });
  });
});

describe("band", () => {
  const headerCard = { header: { title: "customer" }, metrics: [totalMetric, overdueMetric] };

  test("takes the inset of the screen-form column instead of adding its own", async () => {
    await mountDetail(headerCard, inShell);
    expect(part("metrics").className).not.toContain("px-6");
    expect(part("metrics").className).not.toContain("pt-3.5");
    expect(cardOf(part("metrics"))).toBeNull();
  });

  test("inside the head card keeps its own padding", async () => {
    await mountDetail(headerCard);
    expect(cardOf(part("metrics"))).not.toBeNull();
    expect(part("metrics").className).toContain("px-6");
  });
});

describe("metricsPlacement on a phone", () => {
  restoreViewportWidthAfterEach();

  const guided: DetailOverrides = {
    steps: { field: "todo" },
    metrics: [totalMetric],
    tabs: true,
    sections: twoTabs,
  };
  const record = { ...order, todo: [{ id: "s1", title: "Send reminder" }] };

  describe.each([
    ["page header", withPageHeader],
    ["head card", undefined],
  ])("with the %s", (_name, frame) => {
    test("after-guidance orders metrics and tabs after the guidance blocks", async () => {
      await mountDetail(
        { ...guided, metricsPlacement: { narrow: "after-guidance" } },
        {
          record,
          frame,
        },
      );
      const wrapper = part("metrics").closest(".max-md\\:order-1");
      expect(wrapper?.parentElement?.className).toContain("flex-col");
      expect(wrapper?.contains(part("steps"))).toBe(false);
      expect(part("steps").closest("[class*='max-md:order-']")).toBeNull();
      expect(part("tabs").closest(".max-md\\:order-2")).not.toBeNull();
    });

    test("without the placement nothing is reordered", async () => {
      await mountDetail(guided, { record, frame });
      part("steps");
      expect(document.querySelector("[class*='max-md:order-']")).toBeNull();
    });
  });

  test("before-steps puts the steps after the metrics and the tabs after the steps", async () => {
    setViewportWidth(390);
    await mountDetail({ ...guided, metricsPlacement: { narrow: "before-steps" } }, { record });
    expect(part("tabs").closest("[class*='max-md:order-3']")).not.toBeNull();
    expect(screen.getByText("Send reminder").closest("[class*='max-md:order-2']")).not.toBeNull();
  });

  // The flex container that orders the metrics and tabs must not also hold the tab content,
  // otherwise the content (order 0) is laid out before them.
  function sharesFlexParentWithContent(ordered: Element, content: Element): boolean {
    const siblings = ordered.closest("[class*='max-md:order-']")?.parentElement?.children ?? [];
    return Array.from(siblings).some(
      (child) => child.contains(content) && !/max-md:order-[3-9]/.test(child.className),
    );
  }

  test("metrics and tabs are not ordered inside the container of the tab content", async () => {
    setViewportWidth(390);
    const live = { field: "state", ne: "ended" };
    await mountDetail(
      {
        ...guided,
        header: { title: "customer", subtitle: "address", status: "state" },
        summary: { field: "line", icon: "sparkles" },
        banner: { field: "notice" },
        metrics: [totalMetric, { ...overdueMetric, hideOnNarrow: true }],
        metricsPlacement: { narrow: "after-guidance" },
        sections: [
          {
            id: "overview",
            title: "Overview",
            visibleWhen: live,
            groups: [{ title: "Wanted", columns: 6, fields: ["name"] }],
          },
          {
            id: "overview",
            kind: "relatedList",
            title: "Stock",
            visibleWhen: live,
            query: "shop:query:stock",
            columns: [{ field: "make", label: "Make" }],
          },
          { id: "overview", kind: "stepList", title: "Flow", field: "todo", visibleWhen: live },
          { id: "history", title: "History", fields: ["customer"] },
        ],
      },
      { record: { ...record, line: "AI line", notice: { title: "Heads up", text: "Check" } } },
    );
    const content = screen.getByText("Loft 4B");
    expect(part("metrics").closest("[class*='max-md:order-']")).not.toBeNull();
    expect(sharesFlexParentWithContent(part("metrics"), content)).toBe(false);
    expect(sharesFlexParentWithContent(part("tabs"), content)).toBe(false);
  });
});
