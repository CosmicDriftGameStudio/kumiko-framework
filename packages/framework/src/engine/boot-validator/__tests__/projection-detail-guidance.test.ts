// Boot rules of the projectionDetail around its fields: guidance blocks (breadcrumb, summary,
// banner, steps, metrics), section options, and actions in the header, at a field and in a footer.
import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { booting, ruleIdsOf, stubQuery, stubWrite } from "../../__tests__/boot-fixtures.ts";
import {
  customScreen,
  type Loose,
  recordOf,
  registerQueries,
  screenFrom,
} from "./_screen-fixtures.ts";

const RECORD = recordOf("title", "path", "line", "tone", "notice", "steps", "sub");
const detail = (rest: Loose) =>
  booting("shop", (r) => {
    r.queryHandler(stubQuery("order:detail", { outputSchema: RECORD }));
    registerQueries(r, "order:lines", "order:pdf");
    const schema = z.object({ id: z.string(), memo: z.string().optional() });
    r.writeHandler(stubWrite("archive", { schema }));
    r.screen(customScreen("order-edit"));
    r.screen(
      screenFrom({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:order:detail",
        layout: { sections: [{ title: "s", fields: ["title"] }] },
        ...rest,
      }),
    );
  });

const archive = {
  kind: "writeHandler",
  id: "archive",
  label: "actions.archive",
  handler: "shop:write:archive",
};
const edit = { kind: "navigate", id: "edit", label: "actions.edit", screen: "order-edit" };
const banner = (action: Loose) => detail({ banner: { field: "notice", actions: [action] } });
const steps = (action: Loose) => detail({ steps: { field: "steps", actions: [action] } });
const metric = (rest: Loose) =>
  detail({ metrics: [{ field: "title", label: "shop:metric:title", ...rest }] });
const besideSteps = { progress: { field: "steps", placement: "beside-steps" } };
const afterMetrics = { summary: { field: "line", placement: "after-metrics" } };

const facts = { id: "facts", title: "Facts", fields: ["title"] };
const more = { ...facts, id: "more", title: "More" };
const layout = (options: Loose, ...sections: Loose[]) =>
  detail({ layout: { ...options, sections } });
const section = (rest: Loose) => layout({}, { ...facts, ...rest });
const card = (rest: Loose) => layout({ sectionStyle: "cards" }, { ...facts, ...rest });
const stepsAt = (tab: string, options: Loose) =>
  detail({
    steps: { field: "steps", placement: { tab } },
    layout: { ...options, sections: [facts, more] },
  });
const hints = (rest: Loose) =>
  section({
    kind: "relatedList",
    fields: undefined,
    query: "shop:query:order:lines",
    columns: [{ field: "name" }],
    ...rest,
  });
const textBlocks = { display: "textBlocks", valueField: "name" };

const download = (query: string) =>
  detail({
    actions: [{ kind: "download", id: "pdf", label: "actions.pdf", query, icon: "download" }],
  });
const atField = (action: Loose) => section({ fields: [{ field: "title", actions: [action] }] });
const inFooter = (action: Loose) => {
  const memo = { fieldDefs: { memo: { type: "text" } }, fields: ["memo"] };
  const form = { id: "footer", kind: "writeForm", placement: "footer", ...memo };
  return layout({}, facts, { ...form, actions: [action] });
};
const custom = { ...archive, id: "custom-thing" };
const unregisteredIcon = { ...custom, icon: "refresh-cw" };

describe("projectionDetail", () => {
  test.each<[string, () => void]>(
    Object.entries({
      "all four guidance blocks with actions": detail({
        breadcrumb: { field: "path" },
        summary: { field: "line", toneField: "tone" },
        banner: { field: "notice", actions: [archive] },
        steps: { field: "steps", subtitleField: "sub", actions: [archive] },
      }),
      "progress beside steps": detail({ ...besideSteps, steps: { field: "steps" } }),
      "a summary after metrics": detail({
        ...afterMetrics,
        metrics: [{ field: "title", label: "Title" }],
      }),
      "a metric with toneField": metric({ toneField: "tone" }),
      "a metric with subField": metric({ subField: "sub" }),
      "a metric with visibleWhen": metric({ visibleWhen: { field: "tone", eq: "x" } }),
      mobileSummary: detail({ mobileSummary: "line" }),
      "textBlocks on a column": hints(textBlocks),
      "a next step with contact and action": detail({
        nextStep: {
          field: "title",
          dueField: "line",
          contact: { fields: ["sub"], action: archive },
        },
      }),
      "showHeader false on a plain table": hints({ showHeader: false }),
      "a section width with sectionStyle cards": card({ width: "half" }),
      "a download with a registered query": download("shop:query:order:pdf"),
      "a field action visible on a field of the record": atField({
        ...archive,
        visible: { field: "title", eq: "x" },
      }),
      // Both places show text buttons, so an action without a known icon is fine there.
      "a footer action without an icon": inFooter(custom),
      "a field action without an icon": atField(custom),
    }),
  )("accepts %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toEqual([]);
  });

  describe.each(
    Object.entries<Record<string, () => void>>({
      "projection-detail/guidance-field-empty": {
        "an empty summary field": detail({ summary: { field: "" } }),
        "a blank progress field": detail({ progress: { field: " " } }),
        "an empty metric toneField": metric({ toneField: "" }),
      },
      "projection-detail/progress-beside-steps-without-steps": {
        "progress beside missing steps": detail(besideSteps),
      },
      "projection-detail/summary-after-metrics-without-metrics": {
        "a summary after missing metrics": detail(afterMetrics),
      },
      "projection-detail/guidance-action-show-on-tabs": {
        "showOnTabs on a banner action": banner({ ...archive, showOnTabs: ["a"] }),
      },
      "screen/header-action-row-click": {
        "rowClick on a steps action": steps({ ...edit, rowClick: true }),
      },
      "screen/confirm-title-without-dialog": {
        "confirmTitle alone on a banner action": banner({ ...archive, confirmTitle: "title" }),
        "confirmTitle alone on a steps action": steps({ ...archive, confirmTitle: "title" }),
      },
      "screen/navigate-target-unresolved": {
        "a steps action to an unknown screen": steps({ ...edit, screen: "ghost" }),
      },
      "screen/action-icon": {
        "a banner action without an icon": banner(custom),
        "a section title action without an icon": section({ actions: [custom] }),
        "an unregistered icon in the footer": inFooter(unregisteredIcon),
        "an unregistered icon at a field": atField(unregisteredIcon),
      },
      "query/output-field-missing": {
        "an unknown summary field": detail({ summary: { field: "ghost" } }),
        "an unknown nextStep.dueField": detail({
          nextStep: { field: "title", dueField: "ghost" },
        }),
        "an unknown steps.subtitleField": detail({
          steps: { field: "steps", subtitleField: "ghost" },
        }),
        "an unknown metric toneField": metric({ toneField: "ghost" }),
        "an unknown metric subField": metric({ subField: "ghost" }),
        "an unknown metric visibleWhen field": metric({ visibleWhen: { field: "ghost", eq: "x" } }),
        "an unknown mobileSummary": detail({ mobileSummary: "ghost" }),
      },
      "field-condition/all-needs-two-conditions": {
        "an empty all in a metric": metric({ visibleWhen: { all: [] } }),
        "an empty all in a section": section({ visibleWhen: { all: [] } }),
      },
      "query/not-registered": {
        "a download with an unknown query": download("shop:query:ghost"),
      },
      "projection-detail/presentation-option-invalid": {
        "tabBadge without tabs": section({ tabBadge: "count" }),
        "steps in a tab without tabs": stepsAt("facts", {}),
        "steps in an unknown tab": stepsAt("nope", { mode: "tabs" }),
        "stackWithPrevious without cards": layout({}, facts, { ...more, stackWithPrevious: true }),
        "stackWithPrevious on the first section": card({ stackWithPrevious: true }),
        "a section width without cards": section({ width: "half" }),
        "a half section only on narrow": card({ width: "half", showOnNarrowOnly: true }),
        "cards with photosBeside": detail({
          photosBeside: true,
          layout: { sectionStyle: "cards", sections: [facts] },
        }),
        "textBlocks without valueField": hints({ display: "textBlocks" }),
        "textBlocks titleField that is no column": hints({ ...textBlocks, titleField: "typo" }),
        "textBlocks metaField that is no column": hints({ ...textBlocks, metaField: "typo" }),
        "textBlocks valueField that is no column": hints({ ...textBlocks, valueField: "typo" }),
        "valueField without textBlocks": hints({ valueField: "body" }),
        "history without valueField": hints({ display: "history", titleField: "name" }),
        "headerProgress on a field that is no column": hints({
          headerProgress: { field: "typo", equals: true },
        }),
        "showHeader false with textBlocks": hints({ showHeader: false, ...textBlocks }),
        "showHeader false with a photoGrid": hints({
          showHeader: false,
          photoGrid: { imageField: "file" },
        }),
        "a photoGrid with both image sources": hints({
          photoGrid: { imageField: "file", imageUrlField: "url" },
        }),
      },
    }),
  )("%s", (rule, cases) => {
    test.each(Object.entries(cases))("rejects %s", (_name, boot) => {
      expect(ruleIdsOf(boot)).toContain(rule);
    });
  });

  test.each<[RegExp, () => void]>([
    [
      /fieldAction "title\.archive" visible\.field references unknown field "ghost"/,
      atField({ ...archive, visible: { field: "ghost", eq: 1 } }),
    ],
    [
      /fieldAction "title\.archive" payload references unknown field "ghost"/,
      atField({ ...archive, payload: { pick: ["ghost"] } }),
    ],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});
