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
const SORTABLE_LIST_SCHEMA = z.object({
  sort: z.string().optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
  namedFilter: z.string().optional(),
});

type ListFeatureOptions = {
  readonly listSchema?: z.ZodObject;
  readonly summarySchema?: z.ZodObject;
  readonly screen?: Record<string, unknown>;
};

function listFeature(options: ListFeatureOptions) {
  return defineFeature("shop", (r) => {
    r.queryHandler(
      stubQuery("order:list", {
        schema: options.listSchema ?? SORTABLE_LIST_SCHEMA,
        access: OPEN_TO_ALL,
      }),
    );
    if (options.summarySchema !== undefined) {
      r.queryHandler(
        stubQuery("order:summary", {
          schema: options.summarySchema,
          access: OPEN_TO_ALL,
          result: { items: [] },
        }),
      );
    }
    r.screen({
      id: "orders",
      type: "projectionList",
      query: "shop:query:order:list",
      columns: [{ field: "number", label: "shop:col:number" }, "urgency"],
      defaultSort: { field: "number", dir: "asc" },
      ...options.screen,
    } as never);
  });
}

const URGENCY_OPTION = { field: "urgency", dir: "desc", label: "shop:sort:urgency" };
const SUMMARY_QUERY = "shop:query:order:summary";

const SORT_RULE = "list/sort-option-not-sortable";
const HIDDEN_OPTION = { field: "hidden", dir: "asc", label: "shop:sort:hidden" };

describe("projectionList sortOptions", () => {
  test.each<[string, ListFeatureOptions]>([
    ["a query that sorts and lists the field boots", { screen: { sortOptions: [URGENCY_OPTION] } }],
    [
      "a field the query sorts by needs no column of its own",
      { screen: { sortOptions: [HIDDEN_OPTION] } },
    ],
  ])("%s", (_case, options) => {
    expect(ruleIdsOf([listFeature(options)])).not.toContain(SORT_RULE);
  });

  test(`a query without sort and sortDirection is ${SORT_RULE}`, () => {
    const feature = listFeature({
      listSchema: z.object({}),
      screen: { sortOptions: [URGENCY_OPTION], defaultSort: undefined },
    });
    expect(ruleIdsOf([feature])).toContain(SORT_RULE);
  });
});

describe("table.summaryRow", () => {
  const withNamedFilter = { namedFilters: [{ id: "open", label: "shop:filter:open" }] };
  const summaryRow = (query: string) => ({ table: { summaryRow: { query } } });

  test("a registered query that accepts the list keys boots", () => {
    const feature = listFeature({
      summarySchema: z.object({ namedFilter: z.string().optional() }),
      screen: { ...withNamedFilter, ...summaryRow(SUMMARY_QUERY) },
    });
    const ids = ruleIdsOf([feature]);
    expect(ids).not.toContain("list/summary-row-query-unknown");
    expect(ids).not.toContain("list/summary-row-query-accepts-list-keys");
  });

  test.each<[string, ListFeatureOptions, string]>([
    ["an unregistered query", { screen: summaryRow(SUMMARY_QUERY) }, "query-unknown"],
    [
      "a schema without the namedFilter key the list sends",
      {
        summarySchema: z.object({}),
        screen: { ...withNamedFilter, ...summaryRow(SUMMARY_QUERY) },
      },
      "query-accepts-list-keys",
    ],
    ["a summaryRow without a query", { screen: summaryRow("") }, "shape"],
  ])("%s is list/summary-row-%s", (_case, options, rule) => {
    expect(ruleIdsOf([listFeature(options)])).toContain(`list/summary-row-${rule}`);
  });
});

describe("hint column width without table.resizing", () => {
  const WIDTH_RULE = "list-table/column-width-without-resizing";
  const column = (rest: Record<string, unknown>) =>
    listFeature({
      screen: { columns: [{ field: "number", label: "shop:col:number", width: 320, ...rest }] },
    });

  test("a hint column may state width and minWidth", () => {
    const feature = column({ hint: { emptyLabel: "shop:nothing" }, minWidth: 240 });
    expect(ruleIdsOf([feature])).not.toContain(WIDTH_RULE);
  });

  test("any other column still needs table.resizing", () => {
    expect(ruleIdsOf([column({})])).toContain(WIDTH_RULE);
  });
});

function dashboardFeature(panels: readonly Record<string, unknown>[]) {
  return defineFeature("shop", (r) => {
    r.queryHandler(stubQuery("order:now", { access: OPEN_TO_ALL, result: { rows: [] } }));
    r.screen({ id: "help", type: "custom", renderer: { react: "HelpScreen" } } as never);
    r.screen({
      id: "orders",
      type: "projectionList",
      query: "shop:query:order:now",
      columns: ["number"],
      namedFilters: [{ id: "open", label: "shop:filter:open" }],
    } as never);
    r.screen({ id: "overview", type: "dashboard", panels } as never);
  });
}

const NOW_LIST = {
  kind: "list",
  id: "now",
  label: "shop:today:now",
  query: "shop:query:order:now",
  columns: [{ field: "number" }],
};

const STAT = {
  kind: "stat",
  id: "open",
  label: "shop:today:open",
  query: "shop:query:order:now",
  valueField: "total",
};

const LINK_RULE = "dashboard/panel-link-target";
const footerLink = (screen: string, rest: Record<string, string> = {}) => ({
  ...NOW_LIST,
  footerLink: { label: "shop:today:all", screen, ...rest },
});

describe("dashboard list footerLink and stat-group link", () => {
  test("a footerLink to a list screen with its namedFilter boots", () => {
    const feature = dashboardFeature([footerLink("orders", { namedFilter: "open" })]);
    expect(ruleIdsOf([feature])).not.toContain(LINK_RULE);
  });

  test.each<[string, Record<string, unknown>]>([
    ["a footerLink to an unknown screen", footerLink("nowhere")],
    [
      "a footerLink namedFilter the target does not declare",
      footerLink("orders", { namedFilter: "x" }),
    ],
    [
      "a stat-group link to an unknown screen",
      {
        kind: "stat-group",
        id: "inbox",
        label: "shop:today:inbox",
        layout: "strip",
        link: { label: "shop:today:all", screen: "nowhere" },
        stats: [STAT],
      },
    ],
  ])(`%s is ${LINK_RULE}`, (_case, panel) => {
    expect(ruleIdsOf([dashboardFeature([panel])])).toContain(LINK_RULE);
  });
});

describe("dashboard stat navigate to a custom screen", () => {
  const navigating = (navigate: Record<string, string>) =>
    ruleIdsOf([dashboardFeature([{ ...STAT, navigate }])]);

  test("a stat may navigate to a custom screen", () => {
    expect(navigating({ screen: "help" }).filter((id) => id.includes("stat-navigate"))).toEqual([]);
  });

  test("namedFilter on a custom screen target is dashboard/stat-navigate-custom-with-filter", () => {
    expect(navigating({ screen: "help", namedFilter: "open" })).toContain(
      "dashboard/stat-navigate-custom-with-filter",
    );
  });
});

describe("metrics subField", () => {
  function detailFeature(outputFields: readonly string[]) {
    return defineFeature("shop", (r) => {
      r.queryHandler({
        name: "order:detail",
        schema: z.object({}),
        handler: async () => ({}),
        access: OPEN_TO_ALL,
        outputSchema: z.object(Object.fromEntries(outputFields.map((f) => [f, z.string()]))),
      });
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:order:detail",
        layout: { sections: [{ title: "s", fields: ["total"] }] },
        metrics: [{ field: "total", label: "shop:metric:total", subField: "note" }],
      } as never);
    });
  }

  test("a subField missing from the outputSchema is query/output-field-missing", () => {
    expect(ruleIdsOf([detailFeature(["total"])])).toContain("query/output-field-missing");
  });

  test("a subField present in the outputSchema boots", () => {
    expect(ruleIdsOf([detailFeature(["total", "note"])])).not.toContain(
      "query/output-field-missing",
    );
  });
});

describe("list notice link", () => {
  const noticeTo = (screen: string) =>
    listFeature({
      screen: { notice: { text: "shop:notice", link: { label: "shop:go", screen } } },
    });

  test("a link to a registered screen boots", () => {
    expect(ruleIdsOf([noticeTo("orders")])).not.toContain("dashboard/panel-link-target");
  });

  test("a link to a screen that does not exist is dashboard/panel-link-target", () => {
    expect(ruleIdsOf([noticeTo("nowhere")])).toContain("dashboard/panel-link-target");
  });
});
