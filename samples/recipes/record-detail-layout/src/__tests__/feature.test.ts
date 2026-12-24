// Record Detail Layout Showcase — Unit Test (no DB / HTTP needed).
// Proves:
//   - header/metrics/tabs land on the registered ProjectionDetailScreenDefinition
//     exactly as declared (column names, not literals)
//   - relatedList columns collapse the string shorthand like entityList columns do
//   - the boot-validator catches the two mistakes the projectionDetail tabs
//     layout introduces: a metric with an empty label, and a tabs
//     layout with fewer than two sections

import { describe, expect, test } from "bun:test";
import {
  createRegistry,
  defineFeature,
  FILE_STORAGE_PROVIDER_ENV,
  normalizeListColumn,
  validateBoot as validateBootRaw,
} from "@cosmicdrift/kumiko-framework/engine";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { z } from "zod";
import { createOrderDeskFeature } from "../feature";
import {
  answerBriefing,
  answerNextReminder,
  answerOrderDetail,
  answerOrderList,
  answerOrderSummary,
  orderListSchema,
  orderSummarySchema,
} from "../order-board";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  // The upload tab uses a file field; the guard only checks that a provider is named.
  validateBootRaw(withBootValidatorFixture(features), {
    env: { [FILE_STORAGE_PROVIDER_ENV]: "inmemory" },
  });
}

const orderDesk = createOrderDeskFeature();
const registry = createRegistry([orderDesk]);

describe("record-detail-layout showcase — registration", () => {
  test("validateBoot accepts the full registered app", () => {
    expect(() => validateBoot([orderDesk])).not.toThrow();
  });

  test("order-detail registers as projectionDetail with a qualified id", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    expect(screen?.type).toBe("projectionDetail");
  });

  test("header and metrics store column names, not literals", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    expect(screen.header).toEqual({
      title: "customerName",
      shortTitle: "shortTitle",
      narrowTitle: "order-desk.header.narrow-title",
      narrowSubtitle: "narrowSubtitle",
      subtitle: [
        "orderNumber",
        { field: "placedAt", format: { format: "date", dateStyle: "medium" } },
      ],
      status: "status",
      secondaryStatus: "paymentState",
      secondaryStatusFormat: { format: "enumOption", keyPrefix: "order-desk.payment-state" },
    });
    expect(screen.metrics?.map((metric) => metric.field)).toEqual([
      "totalAmount",
      "outstandingAmount",
      "itemCount",
      "placedAt",
    ]);
  });

  test("layout.mode is tabs with two relatedList sections, a chart, a form, one fields section, a step list, and one extension section", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    expect(screen.layout.mode).toBe("tabs");
    expect(screen.layout.sections.map((s) => s.kind)).toStrictEqual([
      "relatedList",
      "relatedList",
      "chart",
      "writeForm",
      "fields",
      "stepList",
      "extension",
    ]);
  });

  test("screen-level actions carry refresh-order, inline download-invoice and the payments-only record-payment", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    expect(screen.actions?.map((a) => a.id)).toEqual([
      "refresh-order",
      "download-invoice",
      "invoice-pdf",
      "record-payment",
    ]);
    expect(screen.inlineActions).toEqual(["download-invoice"]);
  });

  test("a download action names a registered query, takes its payload from the record and shows on one tab", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    expect(screen.actions?.find((a) => a.id === "invoice-pdf")).toMatchObject({
      kind: "download",
      query: "order-desk:query:order:invoice-file",
      payload: { map: { orderId: "id" } },
      showOnTabs: ["payments"],
    });
  });

  test("the payments facet renames the All chip with an i18n key", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    expect(screen.layout.sections.find((s) => s.id === "payments")).toMatchObject({
      facets: [
        { field: "status", allLabel: "order-desk.payments.all" },
        { field: "method", allLabel: false },
      ],
    });
    // `method` has no `defaultFilters` entry, so its active chip can be pressed again to clear it.
    expect(
      (screen.layout.sections.find((s) => s.id === "payments") as { defaultFilters?: unknown })
        .defaultFilters,
    ).toBeUndefined();
  });

  test("orders-by-chip opens on a status segment without an All entry and lists the named filters first", () => {
    const screen = registry.getScreen("order-desk:screen:orders-by-chip");
    if (screen?.type !== "projectionList") throw new Error("expected projectionList");
    expect(screen.facets).toMatchObject([{ field: "status", display: "segment", allLabel: false }]);
    expect(screen.defaultFilters).toEqual({ status: ["processing"] });
    expect(screen.namedFilterFacet).toMatchObject({ placement: "first" });
  });

  test("the today list panel carries a footnote", () => {
    const today = registry.getScreen("order-desk:screen:today");
    if (today?.type !== "dashboard") throw new Error("expected dashboard");
    expect(today.panels.find((p) => p.id === "now")).toMatchObject({
      footnote: "order-desk.today.now-footnote",
    });
  });

  test("the deadlines list keeps a long title on one line", () => {
    const today = registry.getScreen("order-desk:screen:today");
    if (today?.type !== "dashboard") throw new Error("expected dashboard");
    expect(today.panels.find((p) => p.id === "deadlines")).toMatchObject({
      columns: [{ field: "due" }, { field: "title", ellipsis: true }],
    });
  });

  test("the items tab drops its column header row", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    expect(screen.layout.sections.find((s) => s.id === "items")).toMatchObject({
      showHeader: false,
    });
  });

  test("relatedList columns carry their own header label, there is no entity to resolve it from", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    const itemsSection = screen.layout.sections[0];
    if (itemsSection?.kind !== "relatedList") throw new Error("expected relatedList");
    expect(normalizeListColumn(itemsSection.columns[0]!)).toEqual({
      field: "sku",
      label: "order-desk.col.sku",
    });
  });
});

describe("record-detail-layout showcase — guidance", () => {
  test("the orders list carries rowToneField and a hint column", () => {
    const screen = registry.getScreen("order-desk:screen:orders");
    if (screen?.type !== "projectionList") throw new Error("expected projectionList");
    expect(screen.rowToneField).toBe("tone");
    const hint = screen.columns.map((c) => normalizeListColumn(c)).find((c) => c.hint);
    expect(hint?.hint?.detailField).toBe("nextStepDue");
  });

  test("the detail screen declares breadcrumb, summary, banner and steps from query fields", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    expect(screen.breadcrumb).toEqual({ field: "path" });
    expect(screen.summary).toEqual({
      field: "summaryLine",
      narrowField: "summaryShort",
      toneField: "summaryTone",
      showOnTabs: ["items", "payments"],
      placement: "after-metrics",
    });
    expect(screen.banner?.field).toBe("notice");
    expect(screen.steps?.field).toBe("steps");
    const sections = screen.layout.sections;
    expect(sections.find((s) => "tabBadge" in s)?.tabBadge).toBe("order-desk.tab.attach-badge");
    expect(sections.find((s) => s.kind === "stepList")).toMatchObject({
      subtitle: "order-desk.steplist.subtitle",
      subtitleField: "summaryLine",
    });
    expect(screen.progress?.field).toBe("progress");
  });
});

describe("record-detail-layout showcase — work queue", () => {
  test("the orders list offers named filters as a counted select, with sort and empty state", () => {
    const screen = registry.getScreen("order-desk:screen:orders");
    if (screen?.type !== "projectionList") throw new Error("expected projectionList");
    expect(screen.namedFilters?.map((filter) => filter.id)).toEqual([
      "action-needed",
      "reminder-due",
      "ending-soon",
    ]);
    expect(screen.namedFilterFacet).toEqual({
      display: "select",
      showCounts: true,
      label: "order-desk.orders.todo",
      narrowPlacement: "behind-filter",
    });
    const buttons = (screen.rowActions ?? []).filter((action) => action.display === "button");
    expect(buttons.map((action) => [action.id, action.visible])).toEqual([
      ["remind", { field: "canRemind", eq: true }],
      ["open-order", { field: "canRemind", eq: false }],
      ["quick-view", undefined],
    ]);
    const noteAction = (screen.rowActions ?? []).find((action) => action.id === "remind-note");
    expect(noteAction).toMatchObject({
      kind: "drawer",
      headingFields: ["orderNumber", "customerName"],
      params: { pick: ["id"] },
      width: "wide",
      back: true,
    });
    expect(screen.namedFilters?.[0]?.sort).toEqual({ field: "urgency", dir: "desc" });
    expect(screen.namedFilters?.[0]?.emptyState?.title).toBe("order-desk.orders.all-done");
    expect(screen.table?.totals).toBeUndefined();
  });

  test("the list query filters, sorts, counts and aggregates like the screen asks", () => {
    const ask = (payload: object) => answerOrderList(orderListSchema.parse(payload));
    const open = ask({ namedFilter: "action-needed", sort: "urgency", sortDirection: "desc" });
    if (!("rows" in open)) throw new Error("expected rows");
    expect(open.rows.map((row) => row.id)).toEqual(["o1", "o7", "o3", "o4", "o5"]);

    const counted = ask({ namedFilter: "action-needed", limit: 1, totalCount: true });
    if (!("rows" in counted)) throw new Error("expected rows");
    expect(counted.rows).toHaveLength(1);
    expect(counted.total).toBe(5);

    const none = ask({ namedFilter: "reminder-due", totalCount: true });
    if (!("rows" in none)) throw new Error("expected rows");
    expect(none.rows).toHaveLength(0);

    const totals = ask({
      aggregate: { measures: [{ field: "openAmount", kind: "sum" }] },
    });
    if (!("groups" in totals)) throw new Error("expected groups");
    expect(totals.groups[0]?.measures).toEqual([2497]);
  });

  test("the today dashboard counts through the list query and links into the filtered list", () => {
    const screen = registry.getScreen("order-desk:screen:today");
    if (screen?.type !== "dashboard") throw new Error("expected dashboard");
    expect(screen.panels.map((panel) => panel.kind)).toEqual([
      "text",
      "stat-group",
      "list",
      "list",
      "list",
      "stat-group",
    ]);
    const counts = screen.panels.find((panel) => panel.id === "queue-counts");
    if (counts?.kind !== "stat-group") throw new Error("expected stat-group");
    expect(counts.stats.map((stat) => stat.navigate?.namedFilter)).toStrictEqual([
      "action-needed",
      "reminder-due",
      "ending-soon",
    ]);
  });
});

describe("record-detail-layout showcase — board gaps", () => {
  test("the orders list declares sort options, a summary query and a self-sizing hint column", () => {
    const screen = registry.getScreen("order-desk:screen:orders");
    if (screen?.type !== "projectionList") throw new Error("expected projectionList");
    expect(screen.sortOptions?.map((option) => [option.field, option.dir])).toEqual([
      ["urgency", "desc"],
      ["customerName", "asc"],
    ]);
    expect(screen.table?.summaryRow?.query).toBe("order-desk:query:order:summary");
    const hint = screen.columns.map((c) => normalizeListColumn(c)).find((c) => c.hint);
    expect([hint?.width, hint?.minWidth]).toStrictEqual([320, 240]);
  });

  test("the summary query follows the named filter", () => {
    const all = answerOrderSummary(orderSummarySchema.parse({}));
    const open = answerOrderSummary(orderSummarySchema.parse({ namedFilter: "action-needed" }));
    expect(all.items[0]?.value).toBe(8);
    expect(open.items[0]?.value).toBe(5);
    expect(all.items.map((item) => item.label)).toEqual(["Orders", "Open", "Overdue"]);
  });

  test("the today board links its list and stat group and the detail places progress beside the steps", () => {
    const today = registry.getScreen("order-desk:screen:today");
    if (today?.type !== "dashboard") throw new Error("expected dashboard");
    const now = today.panels.find((panel) => panel.id === "now");
    if (now?.kind !== "list") throw new Error("expected the now list");
    expect(now.footerLink?.namedFilter).toBe("action-needed");
    const counts = today.panels.find((panel) => panel.id === "queue-counts");
    if (counts?.kind !== "stat-group") throw new Error("expected stat-group");
    expect([counts.layout, counts.link?.screen]).toStrictEqual(["strip", "orders"]);

    const detail = registry.getScreen("order-desk:screen:order-detail");
    if (detail?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    expect(detail.progress?.placement).toBe("beside-steps");
    expect(detail.metricsPlacement).toEqual({ narrow: "before-steps", wide: "after-guidance" });
    expect(detail.metrics?.map((metric) => metric.subField)).toContain("totalNote");
  });
});

describe("record-detail-layout showcase — phone variants", () => {
  test("the today board limits, collapses and hides panels under sm", () => {
    const today = registry.getScreen("order-desk:screen:today");
    if (today?.type !== "dashboard") throw new Error("expected dashboard");
    const panel = (id: string) => today.panels.find((candidate) => candidate.id === id);
    const now = panel("now");
    const deadlines = panel("deadlines");
    if (now?.kind !== "list" || deadlines?.kind !== "list") throw new Error("expected lists");
    expect(now.narrow).toEqual({ layout: "cards", limit: 3 });
    expect(deadlines.narrow?.field).toBe("title");
    expect(deadlines.narrow?.moreText).toBe("order-desk.today.deadlines-more-narrow");
    expect(deadlines.icon).toEqual({ react: { __component: "DeadlinesIcon" } });
    expect(deadlines.footerLink?.narrowOnly).toBe(true);
    expect(deadlines.rowLink).toEqual({
      screenField: "screen",
      paramsField: "params",
      icon: "chevron",
    });
    expect(panel("customers")?.kind === "list" && panel("customers")).toBeTruthy();
    expect(panel("customers")?.hideOnNarrow).toBe(true);
    expect(panel("money")?.hideOnNarrow).toBe(true);
  });

  test("the detail shortens summary and steps and drops the chain under sm", () => {
    const detail = registry.getScreen("order-desk:screen:order-detail");
    if (detail?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    expect(detail.steps?.narrowLimit).toBe(3);
    expect(detail.progress?.hideOnNarrow).toBe(true);
    expect(answerOrderDetail("o1").steps.length).toBeGreaterThan(3);
  });

  test("the board uses the round-5 phone and row options", () => {
    const today = registry.getScreen("order-desk:screen:today");
    if (today?.type !== "dashboard") throw new Error("expected dashboard");
    const customers = today.panels.find((candidate) => candidate.id === "customers");
    if (customers?.kind !== "list") throw new Error("expected the customers list");
    expect(customers.rowLink).toEqual({ screen: "order-detail", paramField: "params" });
    expect(customers.rowToneMarker).toBe("dot");
    expect(today.panels.find((candidate) => candidate.id === "briefing")?.narrowOrder).toBe(1);
    expect(answerOrderSummary(orderSummarySchema.parse({})).items.map((i) => i.column)).toEqual([
      "orderNumber",
      "openAmount",
      "urgencyLabel",
    ]);
  });

  test("the briefing answers a shorter variant for phones", () => {
    expect(answerBriefing().narrowBlocks.length).toBeGreaterThan(0);
  });
});

describe("record-detail-layout showcase — board gaps round 8", () => {
  test("two narrow-only value columns stand side by side on the phone card", () => {
    const screen = registry.getScreen("order-desk:screen:orders");
    if (screen?.type !== "projectionList") throw new Error("expected projectionList");
    const inline = screen.columns
      .map((column) => normalizeListColumn(column))
      .filter((column) => column.narrowInline === true);
    expect(inline.map((column) => [column.field, column.showOnNarrowOnly])).toEqual([
      ["narrowOpen", true],
      ["narrowStatus", true],
    ]);
    const first = answerOrderList(orderListSchema.parse({}));
    expect("rows" in first && first.rows[0]?.narrowOpen).toBe("€ 312.00 open");
  });

  test("the reminder-due empty state takes its description params from a registered query", () => {
    const screen = registry.getScreen("order-desk:screen:orders");
    if (screen?.type !== "projectionList") throw new Error("expected projectionList");
    const reminder = screen.namedFilters?.find((filter) => filter.id === "reminder-due");
    expect(reminder?.emptyState).toEqual({
      title: "order-desk.orders.all-done",
      description: "order-desk.orders.next-reminder",
      paramsQuery: "order-desk:query:order:next-reminder",
    });
    expect(answerNextReminder()).toEqual({ customer: "Aiko Tanaka", due: "by Friday" });
  });
});

describe("record-detail-layout showcase — empty states", () => {
  test("the payments tab declares a record-dependent empty text ahead of its default", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    const payments = screen.layout.sections.find((section) => section.id === "payments");
    if (payments?.kind !== "relatedList") throw new Error("expected the payments relatedList");
    expect(payments.emptyState).toEqual({
      title: "order-desk.payments.empty",
      variants: [
        { when: { field: "status", eq: "pending" }, title: "order-desk.payments.empty-pending" },
      ],
    });
  });
});

describe("record-detail-layout showcase — payments row tone", () => {
  test("the payments tab tones its rows with an ordered rule list", () => {
    const screen = registry.getScreen("order-desk:screen:order-detail");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    const payments = screen.layout.sections.find((section) => section.id === "payments");
    if (payments?.kind !== "relatedList") throw new Error("expected the payments relatedList");
    expect(payments.rowTone).toEqual([
      { field: "status", eq: "pending", tone: "warn", fill: true },
      { field: "status", eq: "settled", tone: "ok" },
    ]);
    expect(payments.rowActionsWhen).toEqual({ field: "paymentsCount", ne: 0 });
  });

  test("the orders list opens the detail in a popup with a pressed state, and the upload form names its host entity", () => {
    const list = registry.getScreen("order-desk:screen:orders");
    if (list?.type !== "projectionList") throw new Error("expected projectionList");
    const quickView = list.rowActions?.find((action) => action.id === "quick-view");
    if (quickView?.kind !== "drawer") throw new Error("expected the quick-view drawer action");
    expect(quickView.width).toBe("popup");
    expect(quickView.active).toEqual({ when: { field: "canRemind", eq: false } });

    const detail = registry.getScreen("order-desk:screen:order-detail");
    if (detail?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    const attach = detail.layout.sections.find((section) => section.id === "attach");
    if (attach?.kind !== "writeForm") throw new Error("expected the attach writeForm");
    expect(attach.uploadEntity).toBe("order-attachment");

    const attachments = registry.getScreen("order-desk:screen:attachment-list");
    if (attachments?.type !== "entityList") throw new Error("expected entityList");
    expect(attachments.allowEdit).toBe(false);
  });
});

describe("record-detail-layout showcase — facts page options", () => {
  const facts = () => {
    const screen = registry.getScreen("order-desk:screen:order-facts");
    if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    return screen.layout.sections;
  };

  test("boots with a two-thirds and third pair, a ranged stacked-bars chart and textBlocks with a row action", () => {
    expect(facts().map((section) => section.id)).toStrictEqual([
      "address",
      "contact",
      "daily",
      "notes",
      "history",
    ]);
    expect(facts()[4]).toMatchObject({ display: "history", metaField: "paidAt" });
    expect(facts()[0]).toMatchObject({ width: "two-thirds" });
    expect(facts()[1]).toMatchObject({ width: "third" });
    expect(facts()[2]).toMatchObject({
      kind: "chart",
      chart: { chart: "stacked-bars", ranges: { options: [{ value: "all" }, { days: 7 }] } },
    });
    expect(facts()[3]).toMatchObject({
      display: "textBlocks",
      rowActions: [{ kind: "writeHandler", id: "remind-note" }],
    });
  });

  test("the notes blocks carry chip facets without an All chip and a default language", () => {
    expect(facts()[3]).toMatchObject({
      facets: [{ field: "language", display: "chips", allLabel: false }],
      defaultFilters: { language: ["de"] },
    });
  });
});

describe("record-detail-layout showcase — chart section and copyable field", () => {
  function detailLayout() {
    const detail = registry.getScreen("order-desk:screen:order-detail");
    if (detail?.type !== "projectionDetail") throw new Error("expected projectionDetail");
    return detail.layout.sections;
  }

  test("the chart section stacks in the payments tab and carries its threshold", () => {
    const chart = detailLayout().find((section) => section.kind === "chart");
    expect(chart).toMatchObject({
      id: "payments",
      field: "outstandingTrend",
      chart: {
        chart: "timeseries",
        thresholds: [{ value: 1500, label: "order-desk.chart.credit-limit", tone: "bad" }],
      },
    });
  });

  test("the order number is a copyable detail field backed by the query row", () => {
    const details = detailLayout().find((section) => section.id === "details");
    expect(details !== undefined && "fields" in details ? details.fields : []).toContainEqual({
      field: "orderNumber",
      copyable: true,
    });
    expect(answerOrderDetail("o1").orderNumber).toBe("SO-10482");
  });

  test("a chart field the detail query does not output fails boot", () => {
    const broken = defineFeature("broken-order-desk-chart", (r) => {
      r.queryHandler({
        name: "order:detail",
        schema: z.object({ id: z.string() }),
        handler: async () => ({ id: "1" }),
        outputSchema: z.object({ id: z.string() }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "broken-order-desk-chart:query:order:detail",
        layout: {
          sections: [
            { title: "Details", fields: ["id"] },
            {
              kind: "chart",
              title: "Trend",
              field: "missing",
              chart: { chart: "timeseries" },
            },
          ],
        },
      });
    });
    expect(() => validateBoot([broken])).toThrow(/missing/);
  });

  test("thresholds on a chart kind other than timeseries fail boot", () => {
    const broken = defineFeature("broken-order-desk-threshold", (r) => {
      r.queryHandler({
        name: "order:detail",
        schema: z.object({ id: z.string() }),
        handler: async () => ({ id: "1" }),
        outputSchema: z.object({ id: z.string(), trend: z.unknown() }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "broken-order-desk-threshold:query:order:detail",
        layout: {
          sections: [
            { title: "Details", fields: ["id"] },
            {
              kind: "chart",
              title: "Trend",
              field: "trend",
              chart: { chart: "stacked-bars", thresholds: [{ value: 1 }] },
            },
          ],
        },
      });
    });
    expect(() => validateBoot([broken])).toThrow(/thresholds/);
  });
});

describe("record-detail-layout showcase — boot-validator catches author mistakes", () => {
  test("metric with an empty label fails boot — no fallback to the raw column name", () => {
    const broken = defineFeature("broken-order-desk", (r) => {
      r.queryHandler({
        name: "order:detail",
        schema: z.object({ id: z.string() }),
        handler: async () => ({ id: "1" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "broken-order-desk:query:order:detail",
        metrics: [{ field: "totalAmount", label: "" }],
        layout: { sections: [{ title: "Details", fields: ["id"] }] },
      });
    });
    expect(() => validateBoot([broken])).toThrow(/metric "totalAmount" has no "label"/);
  });

  test("a hint column naming an empty detail field fails boot", () => {
    const broken = defineFeature("broken-order-desk-hint", (r) => {
      r.queryHandler({
        name: "order:list",
        schema: z.object({}),
        handler: async () => ({ rows: [] }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "orders",
        type: "projectionList",
        query: "broken-order-desk-hint:query:order:list",
        columns: [{ field: "nextStep", hint: { detailField: "" } }],
      });
    });
    expect(() => validateBoot([broken])).toThrow(/list\/guidance-field-empty/);
  });

  test("tabs with only one section fails boot", () => {
    const broken = defineFeature("broken-order-desk-tabs", (r) => {
      r.queryHandler({
        name: "order:detail",
        schema: z.object({ id: z.string() }),
        handler: async () => ({ id: "1" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "broken-order-desk-tabs:query:order:detail",
        layout: {
          mode: "tabs",
          sections: [{ id: "only", title: "Only", fields: ["id"] }],
        },
      });
    });
    expect(() => validateBoot([broken])).toThrow(/tabs need at least 2 sections/);
  });
});

describe("record-detail-layout showcase — row link", () => {
  test("the chip list opens the screen each row names, without a rowClick action", () => {
    const screen = registry.getScreen("order-desk:screen:orders-by-chip");
    if (screen?.type !== "projectionList") throw new Error("expected projectionList");
    expect(screen.rowLink).toEqual({ screenField: "actionScreen", paramsField: "actionParams" });
    expect(screen.rowActions).toBeUndefined();
  });
});
