import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { BootValidationError } from "../boot-validator/boot-rule.ts";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { stubQuery, stubWrite } from "./boot-fixtures.ts";

type Feature = Parameters<typeof validateBoot>[0][number];
type Obj = Record<string, unknown>;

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

type FormOptions = {
  readonly fields?: Record<string, Obj>;
  readonly layoutFields: readonly (string | Obj)[];
  readonly fieldDescriptions?: Obj;
  readonly sectionId?: string;
  readonly preview?: Obj;
};

function actionFormFeature(opts: FormOptions): Feature {
  return defineFeature("shop", (r) => {
    r.queryHandler(stubQuery("draft", { access: ACCESS, result: {} }));
    r.writeHandler(stubWrite("approve", { access: ACCESS, data: null }));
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

const assist = {
  query: "shop:query:draft",
  resultField: "message",
  chips: [{ label: "k.short", params: { style: "short" } }],
};
const noteWith = (aiAssist: Obj): Obj => ({ field: "note", aiAssist });
const withHelp = (who: string): FormOptions => ({
  layoutFields: ["note", "count", "hints"],
  fieldDescriptions: { note: { key: "k.help", params: { who } } },
});
const editorForm = (type: string, extra: Obj = {}): FormOptions => ({
  fields: { note: { type }, count: { type: "number" } },
  layoutFields: [{ field: "note", editor: "document", ...extra }, "count"],
});
const previewForm = (section: string): FormOptions => ({
  layoutFields: ["note"],
  sectionId: "recipients",
  preview: { query: "shop:query:draft", facts: [{ field: "n", label: "k.n" }], section },
});

describe("validateBoot — form blocks (aiAssist, valueChips, fieldDescriptions)", () => {
  test.each<[string, FormOptions, string[]]>([
    ["fieldDescriptions param naming a form field", withHelp("count"), []],
    [
      "fieldDescriptions param naming no form field",
      withHelp("nope"),
      ["form/field-text-param-unknown-field"],
    ],
    [
      "a valid aiAssist and valueChips",
      {
        layoutFields: [
          noteWith({ ...assist, prompt: { param: "instruction" } }),
          { field: "count", valueChips: { from: "hints" } },
          "hints",
        ],
        fieldDescriptions: { note: "k.help" },
      },
      [],
    ],
    [
      "aiAssist on a number field",
      { layoutFields: [{ field: "count", aiAssist: assist }] },
      ["form/ai-assist-field-type"],
    ],
    [
      "aiAssist on a sensitive field",
      { fields: { note: { type: "text", sensitive: true } }, layoutFields: [noteWith(assist)] },
      ["form/ai-assist-sensitive-field"],
    ],
    ["editor document on a longText field", editorForm("longText"), []],
    ["editor document on a text field", editorForm("text"), ["form/editor-field-type"]],
    ["preview.section naming a section id", previewForm("recipients"), []],
    [
      "preview.section naming no section id",
      previewForm("ghost"),
      ["action-form-preview/section-unknown"],
    ],
    [
      "a preview list with a file column",
      {
        layoutFields: ["note"],
        preview: {
          query: "shop:query:draft",
          list: { field: "rows", columns: [{ field: "doc", label: "k.doc", type: "file" }] },
        },
      },
      [],
    ],
    [
      "aiAssist with neither chips nor prompt",
      { layoutFields: [noteWith({ query: assist.query, resultField: "message" })] },
      ["form/ai-assist-empty"],
    ],
    [
      "aiAssist chip without params",
      { layoutFields: [noteWith({ ...assist, chips: [{ label: "k.short", params: {} }] })] },
      ["form/ai-assist-chip-invalid"],
    ],
    [
      "aiAssist with an empty resultField",
      { layoutFields: [noteWith({ ...assist, resultField: "" })] },
      ["form/ai-assist-result-field-empty"],
    ],
    [
      "aiAssist prompt with an empty param",
      { layoutFields: [noteWith({ ...assist, prompt: { param: " " } })] },
      ["form/ai-assist-prompt-param-empty"],
    ],
    [
      "valueChips on a text field",
      { layoutFields: [{ field: "note", valueChips: { from: "hints" } }, "hints"] },
      ["form/value-chips-field-type"],
    ],
    [
      "valueChips.from naming an unknown field",
      { layoutFields: [{ field: "count", valueChips: { from: "ghost" } }] },
      ["form/value-chips-unknown-field"],
    ],
    [
      "fieldDescriptions naming an unknown field",
      { layoutFields: ["note"], fieldDescriptions: { ghost: "k" } },
      ["form/field-description-unknown-field"],
    ],
    [
      "aiAssist.contextFields naming an unknown field",
      { layoutFields: [noteWith({ ...assist, contextFields: ["ghost"] })] },
      ["form/ai-assist-context-field-unknown"],
    ],
    [
      "aiAssist.contextFields naming a form field",
      { layoutFields: [noteWith({ ...assist, contextFields: ["count"] }), "count"] },
      [],
    ],
  ])("%s", (_case, opts, ruleIds) => {
    expect(bootRuleIds(actionFormFeature(opts))).toEqual(ruleIds);
  });

  const fillAction = { query: "shop:query:draft", label: "k.fill", resultField: "x" };
  test.each<[string, FormOptions, string]>([
    [
      "aiAssist.query that is no query handler",
      { layoutFields: [noteWith({ ...assist, query: "shop:query:ghost" })] },
      "query/not-registered",
    ],
    [
      "editor document with fillAction",
      editorForm("longText", { fillAction }),
      "form/editor-field-type",
    ],
    [
      "editor document with valueChips",
      editorForm("longText", { valueChips: { from: "count" } }),
      "form/editor-field-type",
    ],
  ])("%s is rejected", (_case, opts, ruleId) => {
    expect(bootRuleIds(actionFormFeature(opts))).toContain(ruleId);
  });
});

function listFeature(column: Obj): Feature {
  return defineFeature("shop", (r) => {
    r.queryHandler(stubQuery("order:list", { access: ACCESS }));
    r.screen({
      id: "order-list",
      type: "projectionList",
      query: "shop:query:order:list",
      columns: [column as never],
    });
  });
}

describe("validateBoot — list blocks (pill columns, photoGrid)", () => {
  test.each<[string, Obj, string[]]>([
    ["a pill column", { pillField: "state", pillToneField: "tone" }, []],
    ["pillToneField without pillField", { pillToneField: "tone" }, ["list/pill-tone-without-pill"]],
    [
      "pillField together with display",
      { pillField: "state", display: "badge" },
      ["list/pill-with-display"],
    ],
    ["badgeDetailField on a badge column", { display: "badge", badgeDetailField: "state" }, []],
    [
      "badgeDetailField without display badge",
      { badgeDetailField: "state" },
      ["list/badge-detail-without-badge"],
    ],
    ["iconToneField without iconField", { iconToneField: "tone" }, ["list/icon-tone-without-icon"]],
    ["an icon column", { iconField: "state", iconToneField: "tone" }, []],
  ])("%s", (_case, column, ruleIds) => {
    expect(bootRuleIds(listFeature({ field: "note", ...column }))).toEqual(ruleIds);
  });

  test.each<[string, Obj, string[]]>([
    [
      "a field that is not a column",
      { imageField: "ghost" },
      ["list/photo-grid-field-not-in-columns"],
    ],
    ["columns", { imageField: "photo", captionField: "label" }, []],
  ])("photoGrid on %s", (_case, photoGrid, ruleIds) => {
    const related = { kind: "relatedList", title: "Photos", query: "shop:query:order:stock" };
    const section = { ...related, columns: ["photo", "label"], photoGrid };
    expect(bootRuleIds(detailWithSections([section], {}, false))).toEqual(ruleIds);
  });
});

function detailWithSections(sections: readonly Obj[], extra: Obj = {}, tabs = true): Feature {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "order:detail",
      schema: z.object({}),
      outputSchema: z.object({ note: z.string(), state: z.string() }),
      handler: async () => ({ note: "n", state: "open" }),
      access: ACCESS,
    });
    r.queryHandler(stubQuery("order:stock", { access: ACCESS }));
    r.screen({
      id: "order-detail",
      type: "projectionDetail",
      query: "shop:query:order:detail",
      ...extra,
      layout: { ...(tabs && { mode: "tabs" as const }), sections: sections as never },
    });
  });
}

const overview: Obj = { id: "overview", title: "Overview", fields: ["note"] };
const history: Obj = { id: "history", title: "History", fields: ["note"] };
const stepList = (rest: Obj = {}): Obj => ({
  id: "history",
  kind: "stepList",
  title: "Steps",
  field: "note",
  ...rest,
});
const overviewBlocks: Obj[] = [
  overview,
  {
    id: "overview",
    kind: "relatedList",
    title: "Stock",
    query: "shop:query:order:stock",
    columns: ["name"],
  },
  stepList({ id: "overview" }),
];
const aboveTabs: Obj = { kind: "stepList", field: "note", placement: "above-tabs" };
const metricTo = (tab: string): Obj => ({
  metrics: [{ field: "note", label: "shop.metric.note", navigate: { tab } }],
});
const conditional = (field: string) => [
  overview,
  { ...history, visibleWhen: { field, eq: "open" } },
];
const chart = (config: Obj, rest: Obj = {}) => [
  overview,
  { id: "history", kind: "chart", title: "Trend", field: "note", chart: config, ...rest },
];
const thresholds = [{ value: 90, label: "Limit", tone: "bad" }];
const navigate = { kind: "navigate", label: "Change size", screen: "order-detail", id: "xyzzy" };
const timeseries = { chart: "timeseries" };

describe("validateBoot — projectionDetail tabs, visibleWhen, stepList and chart sections", () => {
  test.each<[string, Obj[], string[]]>([
    ["adjacent sections sharing an id form one tab", [...overviewBlocks, history], []],
    [
      "a section id returning after another tab is a duplicate",
      [overview, history, stepList({ id: "overview" })],
      ["form/tab-id-duplicate"],
    ],
    [
      "an above-tabs stepList is no tab and needs neither title nor id",
      [aboveTabs, overview, history],
      [],
    ],
    [
      "stepList reading a field the query does not output",
      [overview, stepList({ field: "ghost" })],
      [expect.stringContaining("output")],
    ],
    [
      "stepList titleField the query does not output",
      [overview, stepList({ titleField: "ghost" })],
      ["query/output-field-missing"],
    ],
    [
      "stepList subtitleField the query does not output",
      [overview, stepList({ subtitleField: "ghost" })],
      ["query/output-field-missing"],
    ],
    ["visibleWhen on a field the query outputs", conditional("state"), []],
    ["chart reading an output field", chart(timeseries), []],
    [
      "chart reading a ghost field",
      chart(timeseries, { field: "ghost" }),
      [expect.stringContaining("output")],
    ],
    ["thresholds on a timeseries", chart({ ...timeseries, thresholds }), []],
    [
      "thresholds on another chart kind",
      chart({ chart: "stacked-bars", thresholds }),
      ["dashboard/chart-threshold-invalid"],
    ],
    [
      "a chart section action without icon",
      chart(timeseries, { actions: [navigate] }),
      ["screen/action-icon"],
    ],
    [
      "a chart section action with icon",
      chart(timeseries, { actions: [{ ...navigate, icon: "send" }] }),
      [],
    ],
    ["yMax on a timeseries", chart({ ...timeseries, yMax: 100 }), []],
    ["a non-positive yMax", chart({ ...timeseries, yMax: 0 }), ["dashboard/chart-y-max-invalid"]],
    [
      "yMax on another chart kind",
      chart({ chart: "stacked-bars", yMax: 100 }),
      ["dashboard/chart-y-max-invalid"],
    ],
  ])("%s", (_case, sections, ruleIds) => {
    expect(bootRuleIds(detailWithSections(sections))).toEqual(ruleIds);
  });

  test.each<[string, Obj, string[]]>([
    [
      "initialTab pointing at an above-tabs stepList",
      { initialTab: [{ when: { field: "state", eq: "open" }, tab: "flow" }] },
      ["projection-detail/initial-tab-invalid"],
    ],
    [
      "metric navigate.tab pointing at an above-tabs stepList",
      metricTo("flow"),
      ["projection-detail/metric-navigate-tab-unknown"],
    ],
    ["metric navigate.tab pointing at a real tab", metricTo("history"), []],
  ])("%s", (_case, extra, ruleIds) => {
    const flow = { ...aboveTabs, id: "flow", title: "Flow" };
    expect(bootRuleIds(detailWithSections([flow, overview, history], extra))).toEqual(ruleIds);
  });

  test("visibleWhen on a field the query does not output is rejected", () => {
    expect(bootRuleIds(detailWithSections(conditional("ghost")))).not.toEqual([]);
  });

  test("an above-tabs stepList needs layout.mode tabs", () => {
    const sections = [overview, history, aboveTabs];
    expect(bootRuleIds(detailWithSections(sections, {}, false))).toEqual([
      "projection-detail/presentation-option-invalid",
    ]);
    expect(bootRuleIds(detailWithSections(sections))).toEqual([]);
  });
});

function approveForm(extra: Obj = {}, sections: Obj[] = []): Feature {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "order:detail",
      schema: z.object({}),
      outputSchema: z.object({ buyerName: z.string() }),
      handler: async () => ({ buyerName: "x" }),
      access: ACCESS,
    });
    r.writeHandler(stubWrite("approve", { access: ACCESS, data: null }));
    r.screen({
      id: "approve-form",
      type: "actionForm",
      handler: "shop:write:approve",
      fields: { note: { type: "text" } } as never,
      layout: { sections: [{ title: "s", fields: ["note"] }, ...sections] as never },
      ...extra,
    });
  });
}

describe("validateBoot — actionForm sections, fieldBadges and summary.paramsFromLoad", () => {
  test.each<[string, Obj, string]>([
    [
      "stepList",
      { kind: "stepList", title: "Steps", field: "note" },
      "form/step-list-section-unsupported",
    ],
    [
      "chart",
      { kind: "chart", title: "Trend", field: "note", chart: timeseries },
      "form/chart-section-unsupported",
    ],
  ])("%s on an actionForm layout is rejected", (_kind, section, ruleId) => {
    expect(bootRuleIds(approveForm({}, [section]))).toEqual([ruleId]);
  });

  test("fieldBadges naming a field of the form passes, a ghost fails", () => {
    const badge = (field: string) => ({
      fieldBadges: { [field]: { label: "k.open", tone: "warn" } },
    });
    expect(bootRuleIds(approveForm(badge("note")))).toEqual([]);
    expect(bootRuleIds(approveForm(badge("ghost")))).toEqual(["form/field-badge-unknown-field"]);
  });

  test("paramsFromLoad naming a field of the load query passes, a ghost field fails", () => {
    const summary = (field: string) => ({
      load: { query: "shop:query:order:detail" },
      summary: { title: "k.title", paramsFromLoad: [field] },
    });
    expect(bootRuleIds(approveForm(summary("buyerName")))).toEqual([]);
    expect(bootRuleIds(approveForm(summary("ghost")))).toEqual(["query/output-field-missing"]);
  });
});
