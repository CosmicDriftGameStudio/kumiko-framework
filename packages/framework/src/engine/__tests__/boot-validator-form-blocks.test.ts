import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { BootValidationError } from "../boot-validator/boot-rule.ts";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";

type Feature = Parameters<typeof validateBoot>[0][number];

function bootRuleIds(feature: Feature): string[] {
  try {
    validateBoot(withBootValidatorFixture([feature]));
  } catch (e) {
    if (e instanceof BootValidationError) return e.violations.map((v) => v.ruleId);
    throw e;
  }
  return [];
}

const ACCESS = { openToAll: { reason: "test handler callable by any signed-in test user" } };

type Field = Record<string, unknown>;

function actionFormFeature(opts: {
  readonly fields?: Record<string, Field>;
  readonly layoutFields: readonly (string | Field)[];
  readonly fieldDescriptions?: Record<string, unknown>;
  readonly sectionId?: string;
  readonly preview?: Record<string, unknown>;
}): Feature {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "draft",
      schema: z.object({}),
      handler: async () => ({}),
      access: ACCESS,
    });
    r.writeHandler({
      name: "approve",
      schema: z.object({}),
      handler: async () => ({ isSuccess: true as const, data: null }),
      access: ACCESS,
    });
    r.screen({
      id: "approve-form",
      type: "actionForm",
      handler: "shop:write:approve",
      fields: (opts.fields ?? {
        note: { type: "text" },
        count: { type: "number" },
        hints: { type: "jsonb" },
      }) as never,
      layout: {
        sections: [
          {
            ...(opts.sectionId !== undefined && { id: opts.sectionId }),
            title: "s",
            fields: opts.layoutFields as never,
          },
        ],
      },
      ...(opts.preview !== undefined && { preview: opts.preview as never }),
      ...(opts.fieldDescriptions !== undefined && {
        fieldDescriptions: opts.fieldDescriptions as never,
      }),
    });
  });
}

const GOOD_ASSIST = {
  query: "shop:query:draft",
  resultField: "message",
  chips: [{ label: "k.short", params: { style: "short" } }],
};

function noteWith(aiAssist: Record<string, unknown>): Field {
  return { field: "note", aiAssist };
}

describe("validateBoot — form blocks (aiAssist, valueChips, fieldDescriptions)", () => {
  test("fieldDescriptions params must name fields of the form", () => {
    const withParam = (param: string) =>
      bootRuleIds(
        actionFormFeature({
          layoutFields: ["note", "count", "hints"],
          fieldDescriptions: { note: { key: "k.help", params: { who: param } } },
        }),
      );
    expect(withParam("count")).toEqual([]);
    expect(withParam("nope")).toEqual(["form/field-text-param-unknown-field"]);
  });

  test("a valid aiAssist and valueChips pass", () => {
    expect(
      bootRuleIds(
        actionFormFeature({
          layoutFields: [
            noteWith({ ...GOOD_ASSIST, prompt: { param: "instruction" } }),
            { field: "count", valueChips: { from: "hints" } },
            "hints",
          ],
          fieldDescriptions: { note: "k.help" },
        }),
      ),
    ).toEqual([]);
  });

  test("aiAssist.query that is no registered query handler", () => {
    expect(
      bootRuleIds(
        actionFormFeature({
          layoutFields: [noteWith({ ...GOOD_ASSIST, query: "shop:query:ghost" })],
        }),
      ),
    ).toContain("query/not-registered");
  });

  test("aiAssist on a number field", () => {
    expect(
      bootRuleIds(actionFormFeature({ layoutFields: [{ field: "count", aiAssist: GOOD_ASSIST }] })),
    ).toEqual(["form/ai-assist-field-type"]);
  });

  test("aiAssist on a sensitive field", () => {
    expect(
      bootRuleIds(
        actionFormFeature({
          fields: { note: { type: "text", sensitive: true } },
          layoutFields: [noteWith(GOOD_ASSIST)],
        }),
      ),
    ).toEqual(["form/ai-assist-sensitive-field"]);
  });

  test("editor document needs a longText field", () => {
    const withNote = (note: Field) =>
      bootRuleIds(
        actionFormFeature({
          fields: { note, count: { type: "number" } },
          layoutFields: [{ field: "note", editor: "document" }, "count"],
        }),
      );
    expect(withNote({ type: "longText" })).toEqual([]);
    expect(withNote({ type: "text" })).toEqual(["form/editor-field-type"]);
  });

  test("editor document rejects fillAction and valueChips", () => {
    const withExtra = (extra: Record<string, unknown>) =>
      bootRuleIds(
        actionFormFeature({
          fields: { note: { type: "longText" }, count: { type: "number" } },
          layoutFields: [{ field: "note", editor: "document", ...extra }, "count"],
        }),
      );
    expect(
      withExtra({ fillAction: { query: "shop:query:draft", label: "k.fill", resultField: "x" } }),
    ).toContain("form/editor-field-type");
    expect(withExtra({ valueChips: { from: "count" } })).toContain("form/editor-field-type");
  });

  test("preview.section must name a fields section id", () => {
    const withSection = (section: string) =>
      bootRuleIds(
        actionFormFeature({
          layoutFields: ["note"],
          sectionId: "recipients",
          preview: { query: "shop:query:draft", facts: [{ field: "n", label: "k.n" }], section },
        }),
      );
    expect(withSection("recipients")).toEqual([]);
    expect(withSection("ghost")).toEqual(["action-form-preview/section-unknown"]);
  });

  test("preview list accepts a file column", () => {
    expect(
      bootRuleIds(
        actionFormFeature({
          layoutFields: ["note"],
          preview: {
            query: "shop:query:draft",
            list: { field: "rows", columns: [{ field: "doc", label: "k.doc", type: "file" }] },
          },
        }),
      ),
    ).toEqual([]);
  });

  test("aiAssist with neither chips nor prompt", () => {
    expect(
      bootRuleIds(
        actionFormFeature({
          layoutFields: [noteWith({ query: GOOD_ASSIST.query, resultField: "message" })],
        }),
      ),
    ).toEqual(["form/ai-assist-empty"]);
  });

  test("aiAssist chip without params", () => {
    expect(
      bootRuleIds(
        actionFormFeature({
          layoutFields: [noteWith({ ...GOOD_ASSIST, chips: [{ label: "k.short", params: {} }] })],
        }),
      ),
    ).toEqual(["form/ai-assist-chip-invalid"]);
  });

  test("aiAssist with an empty resultField", () => {
    expect(
      bootRuleIds(
        actionFormFeature({ layoutFields: [noteWith({ ...GOOD_ASSIST, resultField: "" })] }),
      ),
    ).toEqual(["form/ai-assist-result-field-empty"]);
  });

  test("aiAssist prompt with an empty param", () => {
    expect(
      bootRuleIds(
        actionFormFeature({
          layoutFields: [noteWith({ ...GOOD_ASSIST, prompt: { param: " " } })],
        }),
      ),
    ).toEqual(["form/ai-assist-prompt-param-empty"]);
  });

  test("valueChips on a text field", () => {
    expect(
      bootRuleIds(
        actionFormFeature({
          layoutFields: [{ field: "note", valueChips: { from: "hints" } }, "hints"],
        }),
      ),
    ).toEqual(["form/value-chips-field-type"]);
  });

  test("valueChips.from naming an unknown field", () => {
    expect(
      bootRuleIds(
        actionFormFeature({ layoutFields: [{ field: "count", valueChips: { from: "ghost" } }] }),
      ),
    ).toEqual(["form/value-chips-unknown-field"]);
  });

  test("fieldDescriptions naming an unknown field", () => {
    expect(
      bootRuleIds(actionFormFeature({ layoutFields: ["note"], fieldDescriptions: { ghost: "k" } })),
    ).toEqual(["form/field-description-unknown-field"]);
  });
});

function listFeature(column: Record<string, unknown>): Feature {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "order:list",
      schema: z.object({}),
      handler: async () => ({ rows: [], nextCursor: null }),
      access: ACCESS,
    });
    r.screen({
      id: "order-list",
      type: "projectionList",
      query: "shop:query:order:list",
      columns: [column as never],
    });
    r.translations({ keys: { "screen:order-list.title": { de: "Liste", en: "List" } } });
  });
}

function detailWithPhotoGrid(photoGrid: Record<string, string>): Feature {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "order:detail",
      schema: z.object({}),
      handler: async () => ({}),
      access: ACCESS,
    });
    r.queryHandler({
      name: "order:photos",
      schema: z.object({}),
      handler: async () => ({ rows: [], nextCursor: null }),
      access: ACCESS,
    });
    r.screen({
      id: "order-detail",
      type: "projectionDetail",
      query: "shop:query:order:detail",
      layout: {
        sections: [
          {
            kind: "relatedList",
            title: "Photos",
            query: "shop:query:order:photos",
            columns: ["photo", "label"],
            photoGrid: photoGrid as never,
          },
        ],
      },
    });
  });
}

describe("validateBoot — list blocks (pill columns, photoGrid)", () => {
  test("a pill column passes", () => {
    expect(
      bootRuleIds(listFeature({ field: "note", pillField: "state", pillToneField: "tone" })),
    ).toEqual([]);
  });

  test("pillToneField without pillField", () => {
    expect(bootRuleIds(listFeature({ field: "note", pillToneField: "tone" }))).toEqual([
      "list/pill-tone-without-pill",
    ]);
  });

  test("pillField together with display", () => {
    expect(
      bootRuleIds(listFeature({ field: "note", pillField: "state", display: "badge" })),
    ).toEqual(["list/pill-with-display"]);
  });

  test("badgeDetailField on a badge column passes", () => {
    expect(
      bootRuleIds(listFeature({ field: "note", display: "badge", badgeDetailField: "state" })),
    ).toEqual([]);
  });

  test("badgeDetailField without display badge", () => {
    expect(bootRuleIds(listFeature({ field: "note", badgeDetailField: "state" }))).toEqual([
      "list/badge-detail-without-badge",
    ]);
  });

  test("iconToneField without iconField", () => {
    expect(bootRuleIds(listFeature({ field: "note", iconToneField: "tone" }))).toEqual([
      "list/icon-tone-without-icon",
    ]);
  });

  test("an icon column passes", () => {
    expect(
      bootRuleIds(listFeature({ field: "note", iconField: "state", iconToneField: "tone" })),
    ).toEqual([]);
  });

  test("photoGrid naming a field that is not a column", () => {
    expect(bootRuleIds(detailWithPhotoGrid({ imageField: "ghost" }))).toEqual([
      "list/photo-grid-field-not-in-columns",
    ]);
  });

  test("photoGrid on columns passes", () => {
    expect(
      bootRuleIds(detailWithPhotoGrid({ imageField: "photo", captionField: "label" })),
    ).toEqual([]);
  });
});

function detailWithSections(
  sections: readonly Record<string, unknown>[],
  extra: Record<string, unknown> = {},
): Feature {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "order:detail",
      schema: z.object({}),
      outputSchema: z.object({ note: z.string(), state: z.string() }),
      handler: async () => ({ note: "n", state: "open" }),
      access: ACCESS,
    });
    r.queryHandler({
      name: "order:stock",
      schema: z.object({}),
      handler: async () => ({ rows: [], nextCursor: null }),
      access: ACCESS,
    });
    r.screen({
      id: "order-detail",
      type: "projectionDetail",
      query: "shop:query:order:detail",
      ...extra,
      layout: { mode: "tabs", sections: sections as never },
    });
  });
}

const OVERVIEW_FIELDS: Record<string, unknown> = {
  id: "overview",
  title: "Overview",
  fields: ["note"],
};
const OVERVIEW_STEPS: Record<string, unknown> = {
  id: "overview",
  kind: "stepList",
  title: "How it works",
  field: "note",
};
const OVERVIEW_BLOCKS: readonly Record<string, unknown>[] = [
  OVERVIEW_FIELDS,
  {
    id: "overview",
    kind: "relatedList",
    title: "Stock",
    query: "shop:query:order:stock",
    columns: ["name"],
  },
  OVERVIEW_STEPS,
];

describe("validateBoot — projectionDetail composite tabs, section visibleWhen, stepList", () => {
  test("adjacent sections sharing an id form one tab", () => {
    expect(
      bootRuleIds(
        detailWithSections([
          ...OVERVIEW_BLOCKS,
          { id: "history", title: "History", fields: ["note"] },
        ]),
      ),
    ).toEqual([]);
  });

  test("a section id that returns after another tab is a duplicate", () => {
    expect(
      bootRuleIds(
        detailWithSections([
          OVERVIEW_FIELDS,
          { id: "history", title: "History", fields: ["note"] },
          OVERVIEW_STEPS,
        ]),
      ),
    ).toEqual(["form/tab-id-duplicate"]);
  });

  const ABOVE_TABS_STEPS: Record<string, unknown> = {
    kind: "stepList",
    field: "note",
    placement: "above-tabs",
  };

  test("an above-tabs stepList is no tab: it needs neither title nor id and does not count as a tab", () => {
    expect(
      bootRuleIds(
        detailWithSections([
          ABOVE_TABS_STEPS,
          OVERVIEW_FIELDS,
          { ...OVERVIEW_FIELDS, id: "history", title: "History" },
        ]),
      ),
    ).toEqual([]);
  });

  test("initialTab pointing at an above-tabs stepList fails boot with the fix named", () => {
    const feature = detailWithSections(
      [
        { ...ABOVE_TABS_STEPS, id: "flow", title: "Flow" },
        OVERVIEW_FIELDS,
        { ...OVERVIEW_FIELDS, id: "history", title: "History" },
      ],
      { initialTab: [{ when: { field: "state", eq: "open" }, tab: "flow" }] },
    );
    expect(bootRuleIds(feature)).toEqual(["projection-detail/initial-tab-invalid"]);
  });

  test("metric navigate.tab pointing at an above-tabs stepList fails boot, a real tab passes", () => {
    const sections = [
      { ...ABOVE_TABS_STEPS, id: "flow", title: "Flow" },
      OVERVIEW_FIELDS,
      { ...OVERVIEW_FIELDS, id: "history", title: "History" },
    ];
    const metricTo = (tab: string) => ({
      metrics: [{ field: "note", label: "shop.metric.note", navigate: { tab } }],
    });
    expect(bootRuleIds(detailWithSections(sections, metricTo("flow")))).toEqual([
      "projection-detail/metric-navigate-tab-unknown",
    ]);
    expect(bootRuleIds(detailWithSections(sections, metricTo("history")))).toEqual([]);
  });

  test("an above-tabs stepList needs layout.mode tabs", () => {
    const withMode = (mode: "tabs" | undefined) =>
      defineFeature("shop", (r) => {
        r.queryHandler({
          name: "order:detail",
          schema: z.object({}),
          outputSchema: z.object({ note: z.string() }),
          handler: async () => ({ note: "n" }),
          access: ACCESS,
        });
        r.screen({
          id: "order-detail",
          type: "projectionDetail",
          query: "shop:query:order:detail",
          layout: {
            ...(mode === undefined ? {} : { mode }),
            sections: [
              { title: "Overview", fields: ["note"], id: "overview" },
              { title: "History", fields: ["note"], id: "history" },
              ABOVE_TABS_STEPS,
            ] as never,
          },
        });
      });
    expect(bootRuleIds(withMode(undefined))).toEqual([
      "projection-detail/presentation-option-invalid",
    ]);
    expect(bootRuleIds(withMode("tabs"))).toEqual([]);
  });

  test("stepList reading a field the query does not output", () => {
    expect(
      bootRuleIds(
        detailWithSections([
          OVERVIEW_FIELDS,
          { id: "history", kind: "stepList", title: "Steps", field: "ghost" },
        ]),
      ),
    ).toEqual([expect.stringContaining("output")]);
  });

  test("stepList titleField on a field the query does not output", () => {
    expect(
      bootRuleIds(
        detailWithSections([
          OVERVIEW_FIELDS,
          { id: "history", kind: "stepList", title: "Steps", field: "note", titleField: "ghost" },
        ]),
      ),
    ).toEqual(["query/output-field-missing"]);
  });

  test("stepList subtitleField on a field the query does not output", () => {
    expect(
      bootRuleIds(
        detailWithSections([
          OVERVIEW_FIELDS,
          {
            id: "history",
            kind: "stepList",
            title: "Steps",
            field: "note",
            subtitleField: "ghost",
          },
        ]),
      ),
    ).toEqual(["query/output-field-missing"]);
  });

  test("visibleWhen on a field the query outputs passes, on a ghost field it fails", () => {
    const withCondition = (field: string): Feature =>
      detailWithSections([
        { id: "overview", title: "Overview", fields: ["note"] },
        { id: "history", title: "History", fields: ["note"], visibleWhen: { field, eq: "open" } },
      ]);
    expect(bootRuleIds(withCondition("state"))).toEqual([]);
    expect(bootRuleIds(withCondition("ghost"))).not.toEqual([]);
  });

  test("stepList on an actionForm layout is rejected", () => {
    expect(
      bootRuleIds(
        defineFeature("shop", (r) => {
          r.writeHandler({
            name: "approve",
            schema: z.object({}),
            handler: async () => ({ isSuccess: true as const, data: null }),
            access: ACCESS,
          });
          r.screen({
            id: "approve-form",
            type: "actionForm",
            handler: "shop:write:approve",
            fields: { note: { type: "text" } } as never,
            layout: {
              sections: [
                { title: "s", fields: ["note"] },
                { kind: "stepList", title: "Steps", field: "note" },
              ],
            } as never,
          });
        }),
      ),
    ).toEqual(["form/step-list-section-unsupported"]);
  });
});

describe("validateBoot — actionForm fieldBadges and aiAssist.contextFields", () => {
  test("fieldBadges naming a field of the form passes, a ghost fails", () => {
    const withBadge = (field: string): Feature =>
      defineFeature("shop", (r) => {
        r.writeHandler({
          name: "approve",
          schema: z.object({}),
          handler: async () => ({ isSuccess: true as const, data: null }),
          access: ACCESS,
        });
        r.screen({
          id: "approve-form",
          type: "actionForm",
          handler: "shop:write:approve",
          fields: { note: { type: "text" } } as never,
          layout: { sections: [{ title: "s", fields: ["note"] }] },
          fieldBadges: { [field]: { label: "k.open", tone: "warn" } },
        });
      });
    expect(bootRuleIds(withBadge("note"))).toEqual([]);
    expect(bootRuleIds(withBadge("ghost"))).toEqual(["form/field-badge-unknown-field"]);
  });

  test("aiAssist.contextFields naming an unknown field", () => {
    expect(
      bootRuleIds(
        actionFormFeature({
          layoutFields: [noteWith({ ...GOOD_ASSIST, contextFields: ["ghost"] })],
        }),
      ),
    ).toEqual(["form/ai-assist-context-field-unknown"]);
    expect(
      bootRuleIds(
        actionFormFeature({
          layoutFields: [noteWith({ ...GOOD_ASSIST, contextFields: ["count"] }), "count"],
        }),
      ),
    ).toEqual([]);
  });
});

describe("validateBoot — actionForm summary.paramsFromLoad", () => {
  const withParams = (field: string): Feature =>
    defineFeature("shop", (r) => {
      r.queryHandler({
        name: "order:detail",
        schema: z.object({}),
        outputSchema: z.object({ buyerName: z.string() }),
        handler: async () => ({ buyerName: "x" }),
        access: ACCESS,
      });
      r.writeHandler({
        name: "approve",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true as const, data: null }),
        access: ACCESS,
      });
      r.screen({
        id: "approve-form",
        type: "actionForm",
        handler: "shop:write:approve",
        fields: { note: { type: "text" } } as never,
        layout: { sections: [{ title: "s", fields: ["note"] }] },
        load: { query: "shop:query:order:detail" },
        summary: { title: "k.title", paramsFromLoad: [field] },
      });
    });

  test("a field of the load query passes, a ghost field fails", () => {
    expect(bootRuleIds(withParams("buyerName"))).toEqual([]);
    expect(bootRuleIds(withParams("ghost"))).toEqual(["query/output-field-missing"]);
  });
});

describe("validateBoot — projectionDetail chart section", () => {
  const chartSection = (field: string, chart: Record<string, unknown>) => ({
    id: "history",
    kind: "chart",
    title: "Trend",
    field,
    chart,
  });

  test("a chart reading an output field passes, a ghost field fails", () => {
    const withField = (field: string): Feature =>
      detailWithSections([OVERVIEW_FIELDS, chartSection(field, { chart: "timeseries" })]);
    expect(bootRuleIds(withField("note"))).toEqual([]);
    expect(bootRuleIds(withField("ghost"))).toEqual([expect.stringContaining("output")]);
  });

  test("thresholds on a timeseries pass, on another chart kind they are rejected", () => {
    const thresholds = [{ value: 90, label: "Limit", tone: "bad" }];
    expect(
      bootRuleIds(
        detailWithSections([
          OVERVIEW_FIELDS,
          chartSection("note", { chart: "timeseries", thresholds }),
        ]),
      ),
    ).toEqual([]);
    expect(
      bootRuleIds(
        detailWithSections([
          OVERVIEW_FIELDS,
          chartSection("note", { chart: "stacked-bars", thresholds }),
        ]),
      ),
    ).toEqual(["dashboard/chart-threshold-invalid"]);
  });

  test("a chart section action is checked like any section action: icon required", () => {
    const withAction = (action: Record<string, unknown>): Feature =>
      detailWithSections([
        OVERVIEW_FIELDS,
        { ...chartSection("note", { chart: "timeseries" }), actions: [action] },
      ]);
    const navigate = { kind: "navigate", label: "Change size", screen: "order-detail" };
    expect(bootRuleIds(withAction({ ...navigate, id: "xyzzy" }))).toEqual(["screen/action-icon"]);
    expect(bootRuleIds(withAction({ ...navigate, id: "xyzzy", icon: "send" }))).toEqual([]);
  });

  test("yMax on a timeseries passes, on another chart kind or non-positive it is rejected", () => {
    const withChart = (chart: Record<string, unknown>): Feature =>
      detailWithSections([OVERVIEW_FIELDS, chartSection("note", chart)]);
    expect(bootRuleIds(withChart({ chart: "timeseries", yMax: 100 }))).toEqual([]);
    expect(bootRuleIds(withChart({ chart: "timeseries", yMax: 0 }))).toEqual([
      "dashboard/chart-y-max-invalid",
    ]);
    expect(bootRuleIds(withChart({ chart: "stacked-bars", yMax: 100 }))).toEqual([
      "dashboard/chart-y-max-invalid",
    ]);
  });

  test("chart on an actionForm layout is rejected", () => {
    expect(
      bootRuleIds(
        defineFeature("shop", (r) => {
          r.writeHandler({
            name: "approve",
            schema: z.object({}),
            handler: async () => ({ isSuccess: true as const, data: null }),
            access: ACCESS,
          });
          r.screen({
            id: "approve-form",
            type: "actionForm",
            handler: "shop:write:approve",
            fields: { note: { type: "text" } } as never,
            layout: {
              sections: [
                { title: "s", fields: ["note"] },
                { kind: "chart", title: "Trend", field: "note", chart: { chart: "timeseries" } },
              ],
            } as never,
          });
        }),
      ),
    ).toEqual(["form/chart-section-unsupported"]);
  });
});
