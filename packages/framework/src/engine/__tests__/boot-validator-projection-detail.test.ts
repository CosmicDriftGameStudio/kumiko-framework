import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import {
  booting,
  editScreen,
  projectionDetail,
  ruleIdsOf,
  stubQuery,
  stubWrite,
  textEntity,
} from "./boot-fixtures.ts";

type Obj = Record<string, unknown>;
type Extra = Partial<ProjectionDetailScreenDefinition>;

const DETAIL = "shop:query:order:detail";
const outputSchema = z.object({ note: z.string(), state: z.string(), openCount: z.number() });

const shop = (screen: Extra, setup?: (r: FeatureRegistrar) => void, stockSchema?: z.ZodType) =>
  booting("shop", (r) => {
    r.queryHandler(stubQuery("order:detail", { outputSchema }));
    r.queryHandler(stubQuery("order:stock", { schema: stockSchema ?? z.object({}) }));
    r.screen(projectionDetail("order-detail", DETAIL, ["note"], screen));
    setup?.(r);
  });
// One cast for all sections, because many cases feed the validator deliberately invalid shapes.
const layoutOf = (sections: readonly Obj[], tabs = true) =>
  ({ layout: { ...(tabs && { mode: "tabs" }), sections } }) as unknown as Extra;
const detail = (...sections: Obj[]) => shop(layoutOf(sections));

const overview = { id: "overview", title: "Overview", fields: ["note"] };
const history = { id: "history", title: "History", fields: ["note"] };
const stock = {
  id: "stock",
  kind: "relatedList",
  title: "Stock",
  query: "shop:query:order:stock",
  columns: ["name"],
};
const steps = (rest: Obj = {}) => ({
  id: "history",
  kind: "stepList",
  title: "Steps",
  field: "note",
  ...rest,
});
const aboveTabs = { kind: "stepList", field: "note", placement: "above-tabs" };

describe("validateBoot — projectionDetail sections", () => {
  const line = (config: Obj = {}, rest: Obj = {}) => ({
    ...steps({ kind: "chart", ...rest }),
    chart: { chart: "timeseries", ...config },
  });
  const bars = (config: Obj) => line({ chart: "stacked-bars", ...config });
  const thresholds = [{ value: 90, label: "Limit", tone: "bad" }];
  const resize = { kind: "navigate", label: "Change size", screen: "order-detail", id: "xyzzy" };
  const conditional = (field: string) => ({ ...history, visibleWhen: { field, eq: "open" } });

  test.each<[string, Obj[]]>([
    [
      "adjacent sections sharing an id as one tab",
      [{ ...stock, id: "overview" }, steps({ id: "overview" }), history],
    ],
    ["an above-tabs stepList without title and id", [aboveTabs, history]],
    ["visibleWhen on an output field", [conditional("state")]],
    ["a chart reading an output field", [line()]],
    ["thresholds on a timeseries", [line({ thresholds })]],
    ["yMax on a timeseries", [line({ yMax: 100 })]],
    ["a chart section action with icon", [line({}, { actions: [{ ...resize, icon: "send" }] })]],
  ])("accepts %s", (_name, sections) => {
    expect(detail(overview, ...sections)).not.toThrow();
  });

  test.each<[string, string, Obj[]]>([
    ["form/tab-id-duplicate", "an id returning later", [history, steps({ id: "overview" })]],
    ["query/output-field-missing", "a ghost stepList field", [steps({ field: "ghost" })]],
    ["query/output-field-missing", "a ghost titleField", [steps({ titleField: "ghost" })]],
    ["query/output-field-missing", "a ghost subtitleField", [steps({ subtitleField: "ghost" })]],
    ["query/output-field-missing", "a ghost visibleWhen field", [conditional("ghost")]],
    ["query/output-field-missing", "a ghost chart field", [line({}, { field: "ghost" })]],
    ["dashboard/chart-threshold-invalid", "thresholds on bars", [bars({ thresholds })]],
    ["screen/action-icon", "a chart action without icon", [line({}, { actions: [resize] })]],
    ["dashboard/chart-y-max-invalid", "a non-positive yMax", [line({ yMax: 0 })]],
    ["dashboard/chart-y-max-invalid", "yMax on bars", [bars({ yMax: 100 })]],
  ])("%s: rejects %s", (ruleId, _name, sections) => {
    expect(ruleIdsOf(detail(overview, ...sections))).toEqual([ruleId]);
  });

  test("an above-tabs stepList needs layout.mode tabs", () => {
    const withoutTabs = shop(layoutOf([overview, history, aboveTabs], false));
    expect(ruleIdsOf(withoutTabs)).toEqual(["projection-detail/presentation-option-invalid"]);
  });

  test("photoGrid reads columns of its list only", () => {
    const grid = (photoGrid: Obj) =>
      shop(layoutOf([{ ...stock, columns: ["photo", "label"], photoGrid }], false));
    expect(grid({ imageField: "photo", captionField: "label" })).not.toThrow();
    expect(ruleIdsOf(grid({ imageField: "ghost" }))).toEqual([
      "list/photo-grid-field-not-in-columns",
    ]);
  });
});

describe("validateBoot — projectionDetail tab targets", () => {
  const flow = { ...aboveTabs, id: "flow", title: "Flow" };
  const withTabs = (extra: Extra) => shop({ ...layoutOf([flow, overview, history]), ...extra });
  const metricTo = (tab: string): Extra => ({
    metrics: [{ field: "note", label: "shop.metric.note", navigate: { tab } }],
  });

  test("a metric may navigate to a tab, but not to an above-tabs stepList", () => {
    expect(withTabs(metricTo("history"))).not.toThrow();
    expect(ruleIdsOf(withTabs(metricTo("flow")))).toEqual([
      "projection-detail/metric-navigate-tab-unknown",
    ]);
  });

  test("initialTab may not point at an above-tabs stepList", () => {
    const initialTab = [{ when: { field: "state", eq: "open" }, tab: "flow" }];
    expect(ruleIdsOf(withTabs({ initialTab }))).toEqual(["projection-detail/initial-tab-invalid"]);
  });

  test("an action redirect names a tab of the target screen", () => {
    const redirecting = (tab: string) => {
      const redirect = { screen: "order-target", idFrom: "id", tab };
      return shop({ actions: [{ ...ACTIVATE, redirect }] }, (r) => {
        r.writeHandler(stubWrite("activate"));
        r.screen(projectionDetail("order-target", DETAIL, [], layoutOf([overview, history])));
      });
    };
    expect(redirecting("history")).not.toThrow();
    expect(redirecting("ghost")).toThrow(/tab "ghost"/);
  });
});

const ACTIVATE = {
  kind: "writeHandler",
  id: "activate",
  icon: "check",
  label: "actions.activate",
  handler: "shop:write:activate",
} as const;

describe("validateBoot — projectionDetail action options", () => {
  const acting = (options: Extra) =>
    shop({ actions: [ACTIVATE], ...options }, (r) => {
      r.writeHandler(stubWrite("activate"));
      r.entity(textEntity("order", ["name"]));
      if (options.detailFor) r.screen(editScreen("order-edit", "order", ["name"]));
    });

  test.each<[Extra]>([
    [{ footerActions: ["activate"] }],
    [{ primaryAction: "activate" }],
    [{ primaryAction: "edit", detailFor: "order" }],
    [{ inlineActions: ["activate"] }],
  ])("accepts %j", (options) => {
    expect(acting(options)).not.toThrow();
  });

  test.each<[RegExp, Extra]>([
    [/primaryAction "ghost" matches no action.*activate/, { primaryAction: "ghost" }],
    [/primaryAction "edit" matches no action.*needs detailFor/, { primaryAction: "edit" }],
    [/inlineActions "ghost" matches no action.*activate/, { inlineActions: ["activate", "ghost"] }],
    [/footerActions "ghost" matches no action/, { footerActions: ["ghost"] }],
  ])("%p: rejects %j", (message, options) => {
    expect(acting(options)).toThrow(message);
  });

  test.each<[Extra]>([[{ primaryAction: "activate" }], [{ inlineActions: ["activate"] }]])(
    "a footerAction may not repeat %j",
    (other) => {
      const boot = acting({ ...other, footerActions: ["activate"] });
      expect(ruleIdsOf(boot)).toEqual(["screen/footer-action-conflict"]);
    },
  );
});

describe("validateBoot — relatedList count badge and facets", () => {
  const limit = z.number().optional();
  const totalCount = z.boolean().optional();
  const countable = z.object({ limit, totalCount });
  const listing = (section: Obj, schema: z.ZodType = countable, tabs = true) =>
    shop(layoutOf([overview, { ...stock, ...section }], tabs), undefined, schema);

  test.each([
    ["a query that accepts limit and totalCount", countable],
    ["a strict query that accepts them", countable.strict()],
  ])("count: true boots on a tab over %s", (_name, schema) => {
    expect(listing({ count: true }, schema)).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    // The declared keys of a loose query are not the full set.
    [/to accept "totalCount"/, listing({ count: true }, countable.loose())],
    [
      /needs query "shop:query:order:stock" to accept "totalCount"/,
      listing({ count: true }, z.object({ limit })),
    ],
    [/to accept "limit"/, listing({ count: true }, z.object({ totalCount }))],
    [/declares both count and countField/, listing({ count: true, countField: "openCount" })],
    [
      /count: true only renders in a layout with mode "tabs"/,
      listing({ count: true }, countable, false),
    ],
    [
      /param facet "id", which only a projectionList/,
      listing({ facets: [{ field: "id", type: "param", label: "Token" }] }),
    ],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});
