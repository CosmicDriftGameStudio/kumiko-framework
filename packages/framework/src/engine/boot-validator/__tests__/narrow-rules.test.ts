// Boot rules of the phone variants: dashboard narrow options, narrow-only columns, steps.narrowLimit.
import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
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

function screensFeature(screens: readonly Record<string, unknown>[]) {
  return defineFeature("shop", (r) => {
    for (const name of ["order:now", "order:detail"]) {
      r.queryHandler({
        name,
        schema: z.object({}),
        handler: async () => ({ rows: [] }),
        access: OPEN_TO_ALL,
      });
    }
    for (const screen of screens) r.screen(screen as never);
  });
}

const dashboard = (panels: readonly Record<string, unknown>[]) =>
  screensFeature([
    {
      id: "orders",
      type: "projectionList",
      query: "shop:query:order:now",
      columns: ["number"],
    },
    { id: "overview", type: "dashboard", panels },
  ]);

const LIST = {
  kind: "list",
  id: "now",
  label: "shop:today:now",
  query: "shop:query:order:now",
  columns: [{ field: "number" }],
};

// A dashboard whose list query declares its output shape (number, extra), so fields beyond the columns can be checked.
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
    r.screen({
      id: "orders",
      type: "projectionList",
      query: "shop:query:order:now",
      columns: ["number"],
    } as never);
    r.screen({ id: "overview", type: "dashboard", panels: [panel] } as never);
  });

const FOOTER_LINK = { label: "shop:today:all", screen: "orders" };

const STAT = {
  kind: "stat",
  id: "open",
  label: "shop:today:open",
  query: "shop:query:order:now",
  valueField: "total",
};

describe("dashboard narrow rules", () => {
  test("a cards list with limit boots", () => {
    const ids = ruleIdsOf([dashboard([{ ...LIST, narrow: { layout: "cards", limit: 3 } }])]);
    expect(ids).toEqual([]);
  });

  test("a non-positive limit is rejected", () => {
    const ids = ruleIdsOf([dashboard([{ ...LIST, narrow: { limit: 0 } }])]);
    expect(ids).toContain("dashboard/list-narrow-invalid");
  });

  test("an unknown layout is rejected", () => {
    const ids = ruleIdsOf([dashboard([{ ...LIST, narrow: { layout: "grid" } }])]);
    expect(ids).toContain("dashboard/list-narrow-invalid");
  });

  test("the line layout needs a footerLink", () => {
    expect(ruleIdsOf([dashboard([{ ...LIST, narrow: { layout: "line" } }])])).toContain(
      "dashboard/list-narrow-line-without-footer-link",
    );
    expect(
      ruleIdsOf([dashboard([{ ...LIST, footerLink: FOOTER_LINK, narrow: { layout: "line" } }])]),
    ).toEqual([]);
  });

  test("stat-group columns need the cards layout and 2 to 4", () => {
    const group = { kind: "stat-group", id: "inbox", stats: [STAT, { ...STAT, id: "late" }] };
    expect(
      ruleIdsOf([
        dashboard([{ ...group, label: "shop:today:inbox", layout: "cards", columns: 3 }]),
      ]),
    ).toEqual([]);
    expect(
      ruleIdsOf([
        dashboard([{ ...group, label: "shop:today:inbox", layout: "cards", columns: 5 }]),
      ]),
    ).toContain("dashboard/stat-group-columns-invalid");
    expect(ruleIdsOf([dashboard([{ ...group, layout: "strip", columns: 3 }])])).toContain(
      "dashboard/stat-group-columns-invalid",
    );
  });

  test("a stat-group child may hide itself unless every child does", () => {
    const group = {
      kind: "stat-group",
      id: "inbox",
      label: "shop:today:inbox",
      layout: "cards",
      stats: [
        { ...STAT, hideOnNarrow: true },
        { ...STAT, id: "other" },
      ],
    };
    expect(ruleIdsOf([dashboard([group])])).toEqual([]);
    const allHidden = {
      ...group,
      stats: [{ ...STAT, hideOnNarrow: true }],
    };
    expect(ruleIdsOf([dashboard([allHidden])])).toContain(
      "dashboard/stat-group-child-hide-on-narrow",
    );
  });

  test("a stat-group whose children all leave the native app is rejected, a web-only narrow hide does not count", () => {
    const group = (stats: readonly Record<string, unknown>[]) => ({
      kind: "stat-group",
      id: "inbox",
      label: "shop:today:inbox",
      layout: "cards",
      stats,
    });
    expect(
      ruleIdsOf([
        dashboard([
          group([
            { ...STAT, hideInNativeApp: true },
            { ...STAT, id: "other" },
          ]),
        ]),
      ]),
    ).toEqual([]);
    expect(
      ruleIdsOf([
        dashboard([
          group([
            { ...STAT, hideInNativeApp: true },
            { ...STAT, id: "other", hideOnNarrow: "web" },
          ]),
        ]),
      ]),
    ).toEqual([]);
    expect(
      ruleIdsOf([
        dashboard([
          group([
            { ...STAT, hideInNativeApp: true },
            { ...STAT, id: "other", hideInNativeApp: true },
          ]),
        ]),
      ]),
    ).toContain("dashboard/stat-group-child-hide-on-narrow");
  });

  test("one child hidden on the web phone and another in the app is no group that vanishes", () => {
    const group = {
      kind: "stat-group",
      id: "inbox",
      label: "shop:today:inbox",
      layout: "cards",
      stats: [
        { ...STAT, hideOnNarrow: "web" },
        { ...STAT, id: "other", hideOnNarrow: "native" },
      ],
    };
    expect(ruleIdsOf([dashboard([group])])).toEqual([]);
  });

  test("column side needs layout main-side and a group child has none", () => {
    const panels = [{ ...LIST, column: "side" }];
    const withLayout = (layout?: string) =>
      screensFeature([
        {
          id: "orders",
          type: "projectionList",
          query: "shop:query:order:now",
          columns: ["number"],
        },
        { id: "overview", type: "dashboard", panels, ...(layout !== undefined && { layout }) },
      ]);
    expect(ruleIdsOf([withLayout()])).toContain("dashboard/layout-invalid");
    expect(ruleIdsOf([withLayout("main-side")])).toEqual([]);
    expect(ruleIdsOf([withLayout("three-col")])).toContain("dashboard/layout-invalid");
    const group = {
      kind: "stat-group",
      id: "inbox",
      label: "shop:today:inbox",
      layout: "cards",
      stats: [{ ...STAT, column: "side" }],
    };
    expect(ruleIdsOf([dashboard([group])])).toContain("dashboard/layout-invalid");
  });

  test("column top needs layout main-side", () => {
    const withLayout = (layout?: string) =>
      screensFeature([
        {
          id: "orders",
          type: "projectionList",
          query: "shop:query:order:now",
          columns: ["number"],
        },
        {
          id: "overview",
          type: "dashboard",
          panels: [{ ...LIST, column: "top" }],
          ...(layout !== undefined && { layout }),
        },
      ]);
    expect(ruleIdsOf([withLayout()])).toContain("dashboard/layout-invalid");
    expect(ruleIdsOf([withLayout("main-side")])).toEqual([]);
  });

  test("a list column variant needs display button", () => {
    const withColumn = (column: Record<string, unknown>) =>
      dashboard([{ ...LIST, columns: [column] }]);
    expect(ruleIdsOf([withColumn({ field: "number", variant: "primary" })])).toContain(
      "dashboard/list-column-variant-invalid",
    );
    expect(
      ruleIdsOf([withColumn({ field: "number", display: "button", variant: "primary" })]),
    ).not.toContain("dashboard/list-column-variant-invalid");
  });

  test("narrowBlocks need blocks", () => {
    const text = { kind: "text", id: "tips" };
    const narrowBlocks = [{ kind: "paragraph", text: "shop:today:tip" }];
    expect(ruleIdsOf([dashboard([{ ...text, narrowBlocks }])])).toContain(
      "dashboard/text-narrow-blocks-without-blocks",
    );
    expect(ruleIdsOf([dashboard([{ ...text, blocks: narrowBlocks, narrowBlocks }])])).toEqual([]);
  });
});

describe("list and detail narrow rules", () => {
  const listWith = (column: Record<string, unknown>) =>
    screensFeature([
      {
        id: "orders",
        type: "projectionList",
        query: "shop:query:order:now",
        columns: [{ field: "number" }, { field: "rent", ...column }],
      },
    ]);

  test("showOnNarrowOnly boots alone and conflicts with hideOnNarrow", () => {
    expect(ruleIdsOf([listWith({ showOnNarrowOnly: true })])).toEqual([]);
    expect(ruleIdsOf([listWith({ showOnNarrowOnly: true, hideOnNarrow: true })])).toContain(
      "list/narrow-only-conflict",
    );
  });

  test("hideOnNarrow: false and hidden: false do not conflict, a pin does", () => {
    expect(
      ruleIdsOf([listWith({ showOnNarrowOnly: true, hideOnNarrow: false, hidden: false })]),
    ).toEqual([]);
    expect(ruleIdsOf([listWith({ showOnNarrowOnly: true, pinned: "left" })])).toContain(
      "list/narrow-only-conflict",
    );
  });

  test("showOnNarrowOnly boots in a dashboard list panel", () => {
    const ids = ruleIdsOf([
      dashboard([{ ...LIST, columns: [{ field: "number", showOnNarrowOnly: true }] }]),
    ]);
    expect(ids).toEqual([]);
  });

  test("narrow.field needs the line layout, any field of the query output may be named", () => {
    const line = { ...LIST, footerLink: FOOTER_LINK };
    expect(
      ruleIdsOf([dashboard([{ ...line, narrow: { layout: "line", field: "number" } }])]),
    ).toEqual([]);
    expect(
      ruleIdsOf([withOutput({ ...line, narrow: { layout: "line", field: "extra" } })]),
    ).toEqual([]);
    expect(
      ruleIdsOf([withOutput({ ...line, narrow: { layout: "line", field: "nope" } })]),
    ).toContain("query/output-field-missing");
    expect(
      ruleIdsOf([dashboard([{ ...line, narrow: { layout: "line", field: "notAColumn" } }])]),
    ).toContain("dashboard/list-narrow-field-unknown");
    expect(
      ruleIdsOf([dashboard([{ ...line, narrow: { layout: "cards", field: "number" } }])]),
    ).toContain("dashboard/list-narrow-field-unknown");
  });

  test("footerLink.narrowOnly satisfies the line layout's footerLink", () => {
    const narrowOnlyLink = { ...FOOTER_LINK, narrowOnly: true };
    expect(
      ruleIdsOf([dashboard([{ ...LIST, footerLink: narrowOnlyLink, narrow: { layout: "line" } }])]),
    ).toEqual([]);
    expect(ruleIdsOf([dashboard([{ ...LIST, narrow: { layout: "line" } }])])).toContain(
      "dashboard/list-narrow-line-without-footer-link",
    );
    expect(ruleIdsOf([dashboard([{ ...LIST, footerLink: narrowOnlyLink }])])).toContain(
      "dashboard/list-narrow-invalid",
    );
    expect(
      ruleIdsOf([
        dashboard([{ ...LIST, footerLink: narrowOnlyLink, narrow: { layout: "cards" } }]),
      ]),
    ).toContain("dashboard/list-narrow-invalid");
  });

  test("narrow.titleField needs the cards layout and a hint column", () => {
    const hinted = {
      ...LIST,
      columns: [{ field: "number", hint: { detailField: "number" } }],
    };
    expect(ruleIdsOf([dashboard([{ ...hinted, narrow: { titleField: "number" } }])])).toEqual([]);
    expect(ruleIdsOf([dashboard([{ ...LIST, narrow: { titleField: "number" } }])])).toContain(
      "dashboard/list-narrow-field-unknown",
    );
    expect(
      ruleIdsOf([
        dashboard([
          { ...hinted, footerLink: FOOTER_LINK, narrow: { layout: "line", titleField: "number" } },
        ]),
      ]),
    ).toContain("dashboard/list-narrow-field-unknown");
  });

  test("narrow.titleField must be a field of the query output", () => {
    const hinted = {
      ...LIST,
      columns: [{ field: "number", hint: { detailField: "number" } }],
    };
    expect(ruleIdsOf([withOutput({ ...hinted, narrow: { titleField: "extra" } })])).toEqual([]);
    expect(ruleIdsOf([withOutput({ ...hinted, narrow: { titleField: "nope" } })])).toContain(
      "query/output-field-missing",
    );
  });

  test("narrow.moreText and icon need the line layout", () => {
    const line = { ...LIST, footerLink: FOOTER_LINK };
    expect(
      ruleIdsOf([
        dashboard([
          { ...line, icon: "clock", narrow: { layout: "line", moreText: "shop:today:more" } },
        ]),
      ]),
    ).toEqual([]);
    expect(
      ruleIdsOf([dashboard([{ ...LIST, narrow: { moreText: "shop:today:more" } }])]),
    ).toContain("dashboard/list-narrow-invalid");
    expect(ruleIdsOf([dashboard([{ ...LIST, icon: "clock" }])])).toContain(
      "dashboard/list-narrow-invalid",
    );
  });

  test("rowToneMarker is bar or dot", () => {
    expect(ruleIdsOf([dashboard([{ ...LIST, rowToneMarker: "dot" }])])).toEqual([]);
    expect(ruleIdsOf([dashboard([{ ...LIST, rowToneMarker: "star" }])])).toContain(
      "dashboard/list-row-tone-marker-invalid",
    );
  });

  test("narrowOrder must be a non-negative integer", () => {
    expect(ruleIdsOf([dashboard([{ ...LIST, narrowOrder: 2 }])])).toEqual([]);
    expect(ruleIdsOf([dashboard([{ ...LIST, narrowOrder: -1 }])])).toContain(
      "dashboard/narrow-order-invalid",
    );
    expect(ruleIdsOf([dashboard([{ ...LIST, narrowOrder: 1.5 }])])).toContain(
      "dashboard/narrow-order-invalid",
    );
  });

  test("narrowLabel on a stat outside a group is rejected", () => {
    expect(ruleIdsOf([dashboard([{ ...STAT, narrowLabel: "shop:today:open-short" }])])).toContain(
      "dashboard/stat-narrow-label-outside-group",
    );
  });

  test("a stat-group icon needs a label and the strip layout", () => {
    const group = { kind: "stat-group", id: "inbox", stats: [STAT, { ...STAT, id: "late" }] };
    expect(ruleIdsOf([dashboard([{ ...group, icon: "inbox" }])])).toContain(
      "dashboard/stat-group-icon-without-titled-strip",
    );
    expect(
      ruleIdsOf([
        dashboard([{ ...group, label: "shop:today:inbox", layout: "strip", icon: "inbox" }]),
      ]),
    ).toEqual([]);
    for (const layout of ["cards", undefined]) {
      expect(
        ruleIdsOf([dashboard([{ ...group, label: "shop:today:inbox", layout, icon: "inbox" }])]),
      ).toContain("dashboard/stat-group-icon-without-titled-strip");
    }
  });

  test("narrowLabel on a group child needs a titled group with the strip layout", () => {
    const group = (extra: Record<string, unknown>, narrowLabel: string) => ({
      kind: "stat-group",
      id: "inbox",
      stats: [{ ...STAT, narrowLabel }],
      ...extra,
    });
    const titledStrip = { label: "shop:today:inbox", layout: "strip" };
    expect(ruleIdsOf([dashboard([group(titledStrip, "shop:today:open-short")])])).toEqual([]);
    expect(ruleIdsOf([dashboard([group({}, "shop:today:open-short")])])).toContain(
      "dashboard/stat-narrow-label-outside-group",
    );
    expect(
      ruleIdsOf([
        dashboard([group({ label: "shop:today:inbox", layout: "cards" }, "shop:today:open-short")]),
      ]),
    ).toContain("dashboard/stat-narrow-label-outside-group");
    expect(ruleIdsOf([dashboard([group(titledStrip, " ")])])).toContain(
      "dashboard/stat-narrow-label-outside-group",
    );
  });

  test("narrowOrder on a group child is rejected, the group itself may set it", () => {
    const group = {
      kind: "stat-group",
      id: "inbox",
      label: "shop:today:inbox",
      layout: "cards",
      stats: [{ ...STAT, narrowOrder: 1 }],
    };
    expect(ruleIdsOf([dashboard([group])])).toContain("dashboard/narrow-order-invalid");
    expect(ruleIdsOf([dashboard([{ ...group, stats: [STAT], narrowOrder: 1 }])])).toEqual([]);
  });

  test("hint.narrowDetailField needs hint.detailField", () => {
    const listWithHint = (hint: Record<string, unknown>) =>
      dashboard([{ ...LIST, columns: [{ field: "number", hint }] }]);
    expect(ruleIdsOf([listWithHint({ narrowDetailField: "number" })])).toContain(
      "list/narrow-detail-field-without-detail-field",
    );
    expect(
      ruleIdsOf([listWithHint({ detailField: "number", narrowDetailField: "number" })]),
    ).toEqual([]);
  });

  test("rowLink.paramField must be a field of the query output", () => {
    const withRowLink = (rowLink: Record<string, unknown>) => withOutput({ ...LIST, rowLink });
    expect(ruleIdsOf([withRowLink({ screen: "orders", paramField: "number" })])).toEqual([]);
    expect(ruleIdsOf([withRowLink({ screen: "orders", paramField: "nope" })])).toContain(
      "query/output-field-missing",
    );
    expect(ruleIdsOf([withRowLink({ screenField: "number", paramsField: "number" })])).toEqual([]);
    expect(ruleIdsOf([withRowLink({ screenField: "nope" })])).toContain(
      "query/output-field-missing",
    );
    expect(ruleIdsOf([withRowLink({ screenField: "number", paramsField: "nope" })])).toContain(
      "query/output-field-missing",
    );
  });

  test("rowLink names screen xor screenField", () => {
    expect(ruleIdsOf([dashboard([{ ...LIST, rowLink: { screenField: "number" } }])])).toEqual([]);
    expect(
      ruleIdsOf([dashboard([{ ...LIST, rowLink: { screen: "orders", screenField: "number" } }])]),
    ).toContain("dashboard/list-row-link-invalid");
    expect(ruleIdsOf([dashboard([{ ...LIST, rowLink: { icon: "arrow" } }])])).toContain(
      "dashboard/list-row-link-invalid",
    );
    expect(ruleIdsOf([dashboard([{ ...LIST, rowLink: { paramsField: "number" } }])])).toContain(
      "dashboard/list-row-link-invalid",
    );
    expect(ruleIdsOf([dashboard([{ ...LIST, rowLink: { screenField: "notAColumn" } }])])).toContain(
      "dashboard/list-row-link-invalid",
    );
    expect(
      ruleIdsOf([dashboard([{ ...LIST, rowLink: { screen: "orders", paramsField: "number" } }])]),
    ).toContain("dashboard/list-row-link-invalid");
  });

  test("rowLink needs an existing screen, a non-empty paramField and a known icon", () => {
    expect(
      ruleIdsOf([dashboard([{ ...LIST, rowLink: { screen: "orders", icon: "chevron" } }])]),
    ).toEqual([]);
    expect(ruleIdsOf([dashboard([{ ...LIST, rowLink: { screen: "missing" } }])]).length).toBe(1);
    expect(
      ruleIdsOf([dashboard([{ ...LIST, rowLink: { screen: "orders", paramField: " " } }])]),
    ).toContain("dashboard/list-row-link-invalid");
    expect(
      ruleIdsOf([dashboard([{ ...LIST, rowLink: { screen: "orders", icon: "star" } }])]),
    ).toContain("dashboard/list-row-link-invalid");
  });

  describe("rowLink.presentation", () => {
    const withDetail = (rowLink: Record<string, unknown>) =>
      screensFeature([
        {
          id: "orders",
          type: "projectionList",
          query: "shop:query:order:now",
          columns: ["number"],
        },
        {
          id: "order-detail",
          type: "projectionDetail",
          query: "shop:query:order:detail",
          idParam: "id",
          layout: { sections: [{ id: "main", title: "Main", fields: ["number"] }] },
        },
        { id: "overview", type: "dashboard", panels: [{ ...LIST, rowLink }] },
      ]);
    const POPUP_ID = "dashboard/list-row-link-invalid";

    test("a popup onto a same-feature projectionDetail with paramField boots", () => {
      expect(
        ruleIdsOf([
          withDetail({ screen: "order-detail", paramField: "number", presentation: "popup" }),
        ]),
      ).toEqual([]);
      expect(
        ruleIdsOf([
          withDetail({ screen: "order-detail", paramField: "number", presentation: "page" }),
        ]),
      ).toEqual([]);
    });

    test("a popup with screenField is rejected", () => {
      expect(ruleIdsOf([withDetail({ screenField: "number", presentation: "popup" })])).toContain(
        POPUP_ID,
      );
      expect(ruleIdsOf([withDetail({ screenField: "number", presentation: "page" })])).toContain(
        POPUP_ID,
      );
    });

    test("a popup onto a projectionDetail of another feature is rejected", () => {
      const other = defineFeature("other", (r) => {
        r.queryHandler({
          name: "order:detail",
          schema: z.object({}),
          handler: async () => ({ rows: [] }),
          access: OPEN_TO_ALL,
        });
        r.screen({
          id: "x-detail",
          type: "projectionDetail",
          query: "other:query:order:detail",
          idParam: "id",
          layout: { sections: [{ id: "main", title: "Main", fields: ["number"] }] },
        } as never);
      });
      const dashboardFeature = screensFeature([
        {
          id: "overview",
          type: "dashboard",
          panels: [
            {
              ...LIST,
              rowLink: {
                screen: "other:screen:x-detail",
                paramField: "number",
                presentation: "popup",
              },
            },
          ],
        },
      ]);
      expect(ruleIdsOf([dashboardFeature, other])).toContain(POPUP_ID);
    });

    test("a popup without paramField is rejected", () => {
      expect(ruleIdsOf([withDetail({ screen: "order-detail", presentation: "popup" })])).toContain(
        POPUP_ID,
      );
    });

    test("a popup onto a screen that is no projectionDetail is rejected", () => {
      expect(
        ruleIdsOf([withDetail({ screen: "orders", paramField: "number", presentation: "popup" })]),
      ).toContain(POPUP_ID);
    });

    test("an unknown presentation is rejected", () => {
      expect(
        ruleIdsOf([
          withDetail({ screen: "order-detail", paramField: "number", presentation: "modal" }),
        ]),
      ).toContain(POPUP_ID);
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
  const group = { kind: "stat-group", id: "inbox", stats: [STAT, { ...STAT, id: "late" }] };
  const strip = { ...group, label: "shop:today:inbox", layout: "strip" };

  test("narrow needs a titled strip", () => {
    expect(ruleIdsOf([dashboard([{ ...group, narrow: { tone: "accent" } }])])).toContain(
      "dashboard/stat-group-narrow-without-titled-strip",
    );
    expect(ruleIdsOf([dashboard([{ ...strip, narrow: { tone: "accent" } }])])).toEqual([]);
  });

  test("an unknown tone is rejected", () => {
    expect(ruleIdsOf([dashboard([{ ...strip, narrow: { tone: "info" } }])])).toContain(
      "dashboard/stat-group-narrow-tone-invalid",
    );
  });
});

describe("reason options on dashboard and projection lists", () => {
  const withHint = (hint: Record<string, unknown>) => ({
    ...LIST,
    columns: [{ field: "number", hint }],
  });

  test("a dashboard list panel needs reasonField for reasonTitleField", () => {
    expect(ruleIdsOf([dashboard([withHint({ reasonTitleField: "number" })])])).toContain(
      "list/reason-option-without-reason-field",
    );
    expect(
      ruleIdsOf([dashboard([withHint({ reasonField: "number", reasonOpenField: "number" })])]),
    ).not.toContain("list/reason-option-without-reason-field");
  });

  test("a projectionList needs reasonField for reasonOpenField", () => {
    const feature = screensFeature([
      {
        id: "orders",
        type: "projectionList",
        query: "shop:query:order:now",
        columns: [{ field: "number", hint: { reasonOpenField: "number" } }],
      },
    ]);
    expect(ruleIdsOf([feature])).toContain("list/reason-option-without-reason-field");
  });
});
