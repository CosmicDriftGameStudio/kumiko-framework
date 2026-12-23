import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { stubQuery } from "../../__tests__/boot-fixtures.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { BootValidationError } from "../boot-rule.ts";

function ruleIdsOf(features: Parameters<typeof validateBootRaw>[0]): readonly string[] {
  try {
    validateBootRaw(withBootValidatorFixture(features));
  } catch (e) {
    if (e instanceof BootValidationError) return e.violations.map((v) => v.ruleId);
    throw e;
  }
  return [];
}

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };

const ORDERS = {
  id: "orders",
  type: "projectionList",
  query: "shop:query:order:now",
  columns: ["number"],
};

function screensFeature(screens: readonly Record<string, unknown>[]) {
  return defineFeature("shop", (r) => {
    for (const name of ["order:now", "order:detail"]) {
      r.queryHandler(stubQuery(name, { access: OPEN_TO_ALL, result: { rows: [] } }));
    }
    for (const screen of screens) r.screen(screen as never);
  });
}

const overview = (panels: readonly Record<string, unknown>[], layout?: string) =>
  screensFeature([
    ORDERS,
    { id: "overview", type: "dashboard", panels, ...(layout !== undefined && { layout }) },
  ]);

const rulesFor = (...panels: Record<string, unknown>[]) => ruleIdsOf([overview(panels)]);

const LIST = {
  kind: "list",
  id: "now",
  label: "shop:today:now",
  query: "shop:query:order:now",
  columns: [{ field: "number" }],
};
const FOOTER_LINK = { label: "shop:today:all", screen: "orders" };
const WITH_FOOTER = { ...LIST, footerLink: FOOTER_LINK };
const HINTED = { ...LIST, columns: [{ field: "number", hint: { detailField: "number" } }] };

// The query declares its output shape (number, extra): fields beyond the columns are checkable.
const withOutput = (panel: Record<string, unknown>) =>
  defineFeature("shop", (r) => {
    r.queryHandler({
      name: "order:now",
      schema: z.object({}),
      handler: async () => ({ rows: [] }),
      access: OPEN_TO_ALL,
      outputSchema: z.object({
        rows: z.array(z.object({ number: z.string(), extra: z.string() })),
      }),
    });
    r.screen(ORDERS as never);
    r.screen({ id: "overview", type: "dashboard", panels: [panel] } as never);
  });
const outputRulesFor = (panel: Record<string, unknown>) => ruleIdsOf([withOutput(panel)]);

const STAT = {
  kind: "stat",
  id: "open",
  label: "shop:today:open",
  query: "shop:query:order:now",
  valueField: "total",
};
const LATE = { ...STAT, id: "late" };
const OTHER = { ...STAT, id: "other" };
const BARE_GROUP = { kind: "stat-group", id: "inbox", stats: [STAT, LATE] };
const CARDS = { ...BARE_GROUP, label: "shop:today:inbox", layout: "cards" };
const STRIP = { ...CARDS, layout: "strip" };
const cardsOf = (...stats: Record<string, unknown>[]) => ({ ...CARDS, stats });

describe("dashboard narrow rules", () => {
  test("a cards list with limit boots", () => {
    expect(rulesFor({ ...LIST, narrow: { layout: "cards", limit: 3 } })).toEqual([]);
  });

  test.each([
    ["a non-positive limit", { limit: 0 }],
    ["an unknown layout", { layout: "grid" }],
  ])("%s is rejected", (_name, narrow) => {
    expect(rulesFor({ ...LIST, narrow })).toContain("dashboard/list-narrow-invalid");
  });

  test("the line layout needs a footerLink", () => {
    expect(rulesFor({ ...LIST, narrow: { layout: "line" } })).toContain(
      "dashboard/list-narrow-line-without-footer-link",
    );
    expect(rulesFor({ ...WITH_FOOTER, narrow: { layout: "line" } })).toEqual([]);
  });

  test("stat-group columns need the cards layout and 2 to 4", () => {
    const RULE = "dashboard/stat-group-columns-invalid";
    expect(rulesFor({ ...CARDS, columns: 3 })).toEqual([]);
    expect(rulesFor({ ...CARDS, columns: 5 })).toContain(RULE);
    expect(rulesFor({ ...BARE_GROUP, layout: "strip", columns: 3 })).toContain(RULE);
  });

  test("a stat-group child may hide itself unless every child does", () => {
    expect(rulesFor(cardsOf({ ...STAT, hideOnNarrow: true }, OTHER))).toEqual([]);
    expect(rulesFor(cardsOf({ ...STAT, hideOnNarrow: true }))).toContain(
      "dashboard/stat-group-child-hide-on-narrow",
    );
  });

  test("a group whose children all leave the native app is rejected, web narrow hides differ", () => {
    const inApp = { ...STAT, hideInNativeApp: true };
    expect(rulesFor(cardsOf(inApp, OTHER))).toEqual([]);
    expect(rulesFor(cardsOf(inApp, { ...OTHER, hideOnNarrow: "web" }))).toEqual([]);
    expect(rulesFor(cardsOf(inApp, { ...OTHER, hideInNativeApp: true }))).toContain(
      "dashboard/stat-group-child-hide-on-narrow",
    );
  });

  test("one child hidden on the web phone and another in the app is no group that vanishes", () => {
    const stats = [
      { ...STAT, hideOnNarrow: "web" },
      { ...OTHER, hideOnNarrow: "native" },
    ];
    expect(rulesFor(cardsOf(...stats))).toEqual([]);
  });

  test("column side needs layout main-side and a group child has none", () => {
    const panels = [{ ...LIST, column: "side" }];
    const rulesWithLayout = (layout?: string) => ruleIdsOf([overview(panels, layout)]);
    expect(rulesWithLayout()).toContain("dashboard/layout-invalid");
    expect(rulesWithLayout("main-side")).toEqual([]);
    expect(rulesWithLayout("three-col")).toContain("dashboard/layout-invalid");
    expect(rulesFor(cardsOf({ ...STAT, column: "side" }))).toContain("dashboard/layout-invalid");
  });

  test("column top needs layout main-side", () => {
    const panels = [{ ...LIST, column: "top" }];
    expect(ruleIdsOf([overview(panels)])).toContain("dashboard/layout-invalid");
    expect(ruleIdsOf([overview(panels, "main-side")])).toEqual([]);
  });

  test("a list column variant needs display button", () => {
    const column = { field: "number", variant: "primary" };
    expect(rulesFor({ ...LIST, columns: [column] })).toContain(
      "dashboard/list-column-variant-invalid",
    );
    expect(rulesFor({ ...LIST, columns: [{ ...column, display: "button" }] })).not.toContain(
      "dashboard/list-column-variant-invalid",
    );
  });

  test("narrowBlocks need blocks", () => {
    const text = { kind: "text", id: "tips" };
    const narrowBlocks = [{ kind: "paragraph", text: "shop:today:tip" }];
    expect(rulesFor({ ...text, narrowBlocks })).toContain(
      "dashboard/text-narrow-blocks-without-blocks",
    );
    expect(rulesFor({ ...text, blocks: narrowBlocks, narrowBlocks })).toEqual([]);
  });
});

describe("list and detail narrow rules", () => {
  const rulesForColumn = (column: Record<string, unknown>) =>
    ruleIdsOf([
      screensFeature([{ ...ORDERS, columns: [{ field: "number" }, { field: "rent", ...column }] }]),
    ]);

  test("showOnNarrowOnly boots alone and conflicts with hideOnNarrow", () => {
    expect(rulesForColumn({ showOnNarrowOnly: true })).toEqual([]);
    expect(rulesForColumn({ showOnNarrowOnly: true, hideOnNarrow: true })).toContain(
      "list/narrow-only-conflict",
    );
  });

  test("hideOnNarrow: false and hidden: false do not conflict, a pin does", () => {
    const off = { showOnNarrowOnly: true, hideOnNarrow: false, hidden: false };
    expect(rulesForColumn(off)).toEqual([]);
    expect(rulesForColumn({ showOnNarrowOnly: true, pinned: "left" })).toContain(
      "list/narrow-only-conflict",
    );
  });

  test("showOnNarrowOnly boots in a dashboard list panel", () => {
    const columns = [{ field: "number", showOnNarrowOnly: true }];
    expect(rulesFor({ ...LIST, columns })).toEqual([]);
  });

  test("narrow.field needs the line layout, any field of the query output may be named", () => {
    const line = (field: string) => ({ ...WITH_FOOTER, narrow: { layout: "line", field } });
    expect(rulesFor(line("number"))).toEqual([]);
    expect(outputRulesFor(line("extra"))).toEqual([]);
    expect(outputRulesFor(line("nope"))).toContain("query/output-field-missing");
    expect(rulesFor(line("notAColumn"))).toContain("dashboard/list-narrow-field-unknown");
    expect(rulesFor({ ...WITH_FOOTER, narrow: { layout: "cards", field: "number" } })).toContain(
      "dashboard/list-narrow-field-unknown",
    );
  });

  test("footerLink.narrowOnly satisfies the line layout's footerLink", () => {
    const narrowOnly = { ...LIST, footerLink: { ...FOOTER_LINK, narrowOnly: true } };
    expect(rulesFor({ ...narrowOnly, narrow: { layout: "line" } })).toEqual([]);
    expect(rulesFor({ ...LIST, narrow: { layout: "line" } })).toContain(
      "dashboard/list-narrow-line-without-footer-link",
    );
    expect(rulesFor(narrowOnly)).toContain("dashboard/list-narrow-invalid");
    expect(rulesFor({ ...narrowOnly, narrow: { layout: "cards" } })).toContain(
      "dashboard/list-narrow-invalid",
    );
  });

  test("narrow.titleField needs the cards layout and a hint column", () => {
    const narrow = { titleField: "number" };
    expect(rulesFor({ ...HINTED, narrow })).toEqual([]);
    expect(rulesFor({ ...LIST, narrow })).toContain("dashboard/list-narrow-field-unknown");
    const asLine = { ...HINTED, footerLink: FOOTER_LINK, narrow: { layout: "line", ...narrow } };
    expect(rulesFor(asLine)).toContain("dashboard/list-narrow-field-unknown");
  });

  test("narrow.titleField must be a field of the query output", () => {
    expect(outputRulesFor({ ...HINTED, narrow: { titleField: "extra" } })).toEqual([]);
    expect(outputRulesFor({ ...HINTED, narrow: { titleField: "nope" } })).toContain(
      "query/output-field-missing",
    );
  });

  test("narrow.moreText and icon need the line layout", () => {
    const narrow = { layout: "line", moreText: "shop:today:more" };
    expect(rulesFor({ ...WITH_FOOTER, icon: "clock", narrow })).toEqual([]);
    expect(rulesFor({ ...LIST, narrow: { moreText: "shop:today:more" } })).toContain(
      "dashboard/list-narrow-invalid",
    );
    expect(rulesFor({ ...LIST, icon: "clock" })).toContain("dashboard/list-narrow-invalid");
  });

  test("rowToneMarker is bar or dot", () => {
    expect(rulesFor({ ...LIST, rowToneMarker: "dot" })).toEqual([]);
    expect(rulesFor({ ...LIST, rowToneMarker: "star" })).toContain(
      "dashboard/list-row-tone-marker-invalid",
    );
  });

  test("narrowOrder must be a non-negative integer", () => {
    expect(rulesFor({ ...LIST, narrowOrder: 2 })).toEqual([]);
    expect(rulesFor({ ...LIST, narrowOrder: -1 })).toContain("dashboard/narrow-order-invalid");
    expect(rulesFor({ ...LIST, narrowOrder: 1.5 })).toContain("dashboard/narrow-order-invalid");
  });

  test("narrowLabel on a stat outside a group is rejected", () => {
    expect(rulesFor({ ...STAT, narrowLabel: "shop:today:open-short" })).toContain(
      "dashboard/stat-narrow-label-outside-group",
    );
  });

  test("a stat-group icon needs a label and the strip layout", () => {
    const RULE = "dashboard/stat-group-icon-without-titled-strip";
    expect(rulesFor({ ...BARE_GROUP, icon: "inbox" })).toContain(RULE);
    expect(rulesFor({ ...STRIP, icon: "inbox" })).toEqual([]);
    expect(rulesFor({ ...CARDS, icon: "inbox" })).toContain(RULE);
    expect(rulesFor({ ...STRIP, layout: undefined, icon: "inbox" })).toContain(RULE);
  });

  test("narrowLabel on a group child needs a titled group with the strip layout", () => {
    const RULE = "dashboard/stat-narrow-label-outside-group";
    const short = "shop:today:open-short";
    const labelled = (group: Record<string, unknown>, narrowLabel: string) => ({
      ...group,
      stats: [{ ...STAT, narrowLabel }],
    });
    expect(rulesFor(labelled(STRIP, short))).toEqual([]);
    expect(rulesFor(labelled({ kind: "stat-group", id: "inbox" }, short))).toContain(RULE);
    expect(rulesFor(labelled(CARDS, short))).toContain(RULE);
    expect(rulesFor(labelled(STRIP, " "))).toContain(RULE);
  });

  test("narrowOrder on a group child is rejected, the group itself may set it", () => {
    expect(rulesFor(cardsOf({ ...STAT, narrowOrder: 1 }))).toContain(
      "dashboard/narrow-order-invalid",
    );
    expect(rulesFor({ ...cardsOf(STAT), narrowOrder: 1 })).toEqual([]);
  });

  test("hint.narrowDetailField needs hint.detailField", () => {
    const withHint = (hint: Record<string, unknown>) => ({
      ...LIST,
      columns: [{ field: "number", hint }],
    });
    expect(rulesFor(withHint({ narrowDetailField: "number" }))).toContain(
      "list/narrow-detail-field-without-detail-field",
    );
    expect(rulesFor(withHint({ detailField: "number", narrowDetailField: "number" }))).toEqual([]);
  });

  test("rowLink.paramField must be a field of the query output", () => {
    const RULE = "query/output-field-missing";
    const linked = (rowLink: Record<string, unknown>) => outputRulesFor({ ...LIST, rowLink });
    expect(linked({ screen: "orders", paramField: "number" })).toEqual([]);
    expect(linked({ screen: "orders", paramField: "nope" })).toContain(RULE);
    expect(linked({ screenField: "number", paramsField: "number" })).toEqual([]);
    expect(linked({ screenField: "nope" })).toContain(RULE);
    expect(linked({ screenField: "number", paramsField: "nope" })).toContain(RULE);
  });

  test("rowLink names screen xor screenField", () => {
    const RULE = "dashboard/list-row-link-invalid";
    const linked = (rowLink: Record<string, unknown>) => rulesFor({ ...LIST, rowLink });
    expect(linked({ screenField: "number" })).toEqual([]);
    expect(linked({ screen: "orders", screenField: "number" })).toContain(RULE);
    expect(linked({ icon: "arrow" })).toContain(RULE);
    expect(linked({ paramsField: "number" })).toContain(RULE);
    expect(linked({ screenField: "notAColumn" })).toContain(RULE);
    expect(linked({ screen: "orders", paramsField: "number" })).toContain(RULE);
  });

  test("rowLink needs an existing screen, a non-empty paramField and a known icon", () => {
    const RULE = "dashboard/list-row-link-invalid";
    const linked = (rowLink: Record<string, unknown>) => rulesFor({ ...LIST, rowLink });
    expect(linked({ screen: "orders", icon: "chevron" })).toEqual([]);
    expect(linked({ screen: "missing" }).length).toBe(1);
    expect(linked({ screen: "orders", paramField: " " })).toContain(RULE);
    expect(linked({ screen: "orders", icon: "star" })).toContain(RULE);
  });

  describe("rowLink.presentation", () => {
    const detailScreen = (id: string, query: string) => ({
      id,
      type: "projectionDetail",
      query,
      idParam: "id",
      layout: { sections: [{ id: "main", title: "Main", fields: ["number"] }] },
    });
    const linkedFeature = (rowLink: Record<string, unknown>) =>
      screensFeature([
        ORDERS,
        detailScreen("order-detail", "shop:query:order:detail"),
        { id: "overview", type: "dashboard", panels: [{ ...LIST, rowLink }] },
      ]);
    const linked = (rowLink: Record<string, unknown>) => ruleIdsOf([linkedFeature(rowLink)]);
    const POPUP_ID = "dashboard/list-row-link-invalid";
    const toDetail = { screen: "order-detail", paramField: "number" };

    test("a popup onto a same-feature projectionDetail with paramField boots", () => {
      expect(linked({ ...toDetail, presentation: "popup" })).toEqual([]);
      expect(linked({ ...toDetail, presentation: "page" })).toEqual([]);
    });

    test("a popup with screenField is rejected", () => {
      expect(linked({ screenField: "number", presentation: "popup" })).toContain(POPUP_ID);
      expect(linked({ screenField: "number", presentation: "page" })).toContain(POPUP_ID);
    });

    test("a popup onto a projectionDetail of another feature is rejected", () => {
      const other = defineFeature("other", (r) => {
        r.queryHandler(stubQuery("order:detail", { access: OPEN_TO_ALL, result: { rows: [] } }));
        r.screen(detailScreen("x-detail", "other:query:order:detail") as never);
      });
      const rowLink = {
        screen: "other:screen:x-detail",
        paramField: "number",
        presentation: "popup",
      };
      const dashboardFeature = screensFeature([
        { id: "overview", type: "dashboard", panels: [{ ...LIST, rowLink }] },
      ]);
      expect(ruleIdsOf([dashboardFeature, other])).toContain(POPUP_ID);
    });

    test("a popup without paramField is rejected", () => {
      expect(linked({ screen: "order-detail", presentation: "popup" })).toContain(POPUP_ID);
    });

    test("a popup onto a screen that is no projectionDetail is rejected", () => {
      const toList = { screen: "orders", paramField: "number", presentation: "popup" };
      expect(linked(toList)).toContain(POPUP_ID);
    });

    test("an unknown presentation is rejected", () => {
      expect(linked({ ...toDetail, presentation: "modal" })).toContain(POPUP_ID);
    });
  });

  test("steps.narrowLimit must be a positive integer", () => {
    const detail = (narrowLimit: number) =>
      screensFeature([
        {
          id: "order-detail",
          type: "projectionDetail",
          query: "shop:query:order:detail",
          layout: { sections: [{ title: "Order", fields: ["name"] }] },
          steps: { field: "steps", narrowLimit },
        },
      ]);
    expect(ruleIdsOf([detail(3)])).toEqual([]);
    expect(ruleIdsOf([detail(0)])).toContain("projection-detail/steps-narrow-limit-invalid");
  });
});

describe("stat-group narrow tone", () => {
  test("narrow needs a titled strip", () => {
    expect(rulesFor({ ...BARE_GROUP, narrow: { tone: "accent" } })).toContain(
      "dashboard/stat-group-narrow-without-titled-strip",
    );
    expect(rulesFor({ ...STRIP, narrow: { tone: "accent" } })).toEqual([]);
  });

  test("an unknown tone is rejected", () => {
    expect(rulesFor({ ...STRIP, narrow: { tone: "info" } })).toContain(
      "dashboard/stat-group-narrow-tone-invalid",
    );
  });
});

describe("reason options on dashboard and projection lists", () => {
  test("a dashboard list panel needs reasonField for reasonTitleField", () => {
    const withHint = (hint: Record<string, unknown>) => ({
      ...LIST,
      columns: [{ field: "number", hint }],
    });
    expect(rulesFor(withHint({ reasonTitleField: "number" }))).toContain(
      "list/reason-option-without-reason-field",
    );
    expect(rulesFor(withHint({ reasonField: "number", reasonOpenField: "number" }))).not.toContain(
      "list/reason-option-without-reason-field",
    );
  });

  test("a projectionList needs reasonField for reasonOpenField", () => {
    const columns = [{ field: "number", hint: { reasonOpenField: "number" } }];
    expect(ruleIdsOf([screensFeature([{ ...ORDERS, columns }])])).toContain(
      "list/reason-option-without-reason-field",
    );
  });
});
