import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { listScreen, stubQuery, textEntity, validateBoot } from "./boot-fixtures.ts";

const OPEN_ACCESS = { openToAll: { reason: "test handler callable by any signed-in test user" } };

const targetFeature = defineFeature("fleet", (r) => {
  r.queryHandler(stubQuery("vehicle:detail", { access: OPEN_ACCESS, result: { name: "x" } }));
  r.screen({
    id: "vehicle-detail",
    type: "projectionDetail",
    query: "fleet:query:vehicle:detail",
    layout: {
      mode: "tabs",
      sections: [
        { id: "overview", title: "Overview", fields: ["name"] },
        { id: "channels", title: "Channels", fields: ["name"] },
      ],
    },
  });
});

function metricFeature(navigate: { screen: string; tab?: string }) {
  return defineFeature("dash", (r) => {
    r.queryHandler(stubQuery("summary", { access: OPEN_ACCESS, result: { name: "x" } }));
    r.screen({
      id: "summary",
      type: "projectionDetail",
      query: "dash:query:summary",
      layout: { sections: [{ title: "Summary", fields: ["name"] }] },
      metrics: [{ field: "name", label: "dash.metrics.name", navigate }],
    });
  });
}

function toolbarFeature(screen: string) {
  return defineFeature("shop", (r) => {
    r.entity(textEntity("product", ["name"]));
    r.screen(
      listScreen("product-list", "product", ["name"], {
        toolbarActions: [{ kind: "navigate", id: "go", label: "shop.go", screen }],
      }),
    );
  });
}

describe("validateBoot — fully qualified navigate targets of another feature", () => {
  test("a metric navigate with the QN of a foreign screen boots", () => {
    expect(() =>
      validateBoot([targetFeature, metricFeature({ screen: "fleet:screen:vehicle-detail" })]),
    ).not.toThrow();
  });

  test("the tab of a QN target is validated against the foreign screen", () => {
    expect(() =>
      validateBoot([
        targetFeature,
        metricFeature({ screen: "fleet:screen:vehicle-detail", tab: "channels" }),
      ]),
    ).not.toThrow();
    expect(() =>
      validateBoot([
        targetFeature,
        metricFeature({ screen: "fleet:screen:vehicle-detail", tab: "unknown" }),
      ]),
    ).toThrow(/navigates to tab "unknown", which is not a section id on target screen/);
  });

  test("an unknown QN target is still rejected", () => {
    expect(() =>
      validateBoot([targetFeature, metricFeature({ screen: "fleet:screen:ghost" })]),
    ).toThrow(/navigate-target "fleet:screen:ghost" does not resolve/);
  });

  test("an entityList toolbar navigate accepts a foreign QN and rejects an unknown one", () => {
    expect(() =>
      validateBoot([targetFeature, toolbarFeature("fleet:screen:vehicle-detail")]),
    ).not.toThrow();
    expect(() => validateBoot([targetFeature, toolbarFeature("fleet:screen:ghost")])).toThrow(
      /navigate-target "fleet:screen:ghost" does not resolve/,
    );
  });
});
