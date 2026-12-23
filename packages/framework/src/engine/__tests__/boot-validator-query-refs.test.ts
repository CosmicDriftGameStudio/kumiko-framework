import { describe, expect, test } from "bun:test";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-types/feature";
import { defineFeature } from "../define-feature.ts";
import { projectionDetail, projectionList, stubQuery, validateBoot } from "./boot-fixtures.ts";

const openStat = {
  kind: "stat",
  id: "open",
  label: "demo:dashboard:panel:open",
  query: "demo:query:open-count",
  valueField: "value",
} as const;

const deadList = defineFeature("ledger", (r) => {
  r.screen(projectionList("schedule-list", "ledger:query:schedule:ghost", ["description"]));
});

// projectionDetail, not entityEdit: screens.ts rejects relatedList there with its own error
// before validateQueryRefs runs, so projectionDetail is the only type that reaches this check.
const deadRelatedList = defineFeature("app", (r) => {
  r.queryHandler(stubQuery("rent:detail", { result: { description: "x" } }));
  r.screen(
    projectionDetail("rent-detail", "app:query:rent:detail", [], {
      layout: {
        sections: [
          {
            kind: "relatedList",
            title: "Payments",
            query: "app:query:rent:payments-ghost",
            columns: ["amount"],
          },
        ],
      },
    }),
  );
});

const deadStat = defineFeature("demo", (r) => {
  r.screen({
    id: "overview",
    type: "dashboard",
    panels: [
      {
        kind: "stat-group",
        id: "net-worth",
        label: "demo:dashboard:group:net-worth",
        stats: [{ ...openStat, id: "assets", query: "demo:query:net-worth:assets-ghost" }],
      },
    ],
  });
});

const deadFilterOptions = defineFeature("demo", (r) => {
  r.queryHandler(stubQuery("open-count", { result: { value: "0" } }));
  r.screen({
    id: "overview",
    type: "dashboard",
    filter: {
      id: "region",
      label: "demo:dashboard:filter:region",
      kind: "select",
      optionsQuery: "demo:query:region:options-ghost",
    },
    panels: [openStat],
  });
});

// a screen's `query` (or a relatedList/dashboard-panel query) must
// resolve to a query-handler actually registered via r.queryHandler(...) —
// mirrors the existing rowAction/toolbarAction handler-existence check.
describe("validateBoot — query QN refs", () => {
  test.each<[string, FeatureDefinition, RegExp]>([
    [
      "projectionList",
      deadList,
      /query "ledger:query:schedule:ghost" is not a registered query-handler/,
    ],
    [
      "projectionDetail relatedList section",
      deadRelatedList,
      /relatedList section "Payments" query "app:query:rent:payments-ghost" is not a registered query-handler/,
    ],
    [
      "dashboard stat-group child",
      deadStat,
      /stat-group "net-worth" child "assets" query "demo:query:net-worth:assets-ghost" is not a registered query-handler/,
    ],
    [
      "dashboard filter optionsQuery",
      deadFilterOptions,
      /filter "region" query "demo:query:region:options-ghost" is not a registered query-handler/,
    ],
  ])("%s with a dead query QN throws", (_case, feature, error) => {
    expect(() => validateBoot([feature])).toThrow(error);
  });

  test("a query registered by a different mounted feature does not throw", () => {
    const provider = defineFeature("catalog", (r) => {
      r.queryHandler(stubQuery("items:list"));
    });
    const consumer = defineFeature("storefront", (r) => {
      r.screen(projectionList("items", "catalog:query:items:list", ["name"]));
    });
    expect(() => validateBoot([provider, consumer])).not.toThrow();
  });
});
