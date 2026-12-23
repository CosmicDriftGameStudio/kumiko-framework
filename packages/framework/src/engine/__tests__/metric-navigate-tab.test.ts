import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { stubQuery, textEntity, validateBoot } from "./boot-fixtures.ts";

const PLAIN = { sections: [{ title: "Main", fields: ["name"] }] };
const TABS = {
  mode: "tabs",
  sections: [
    { id: "overview", title: "Overview", fields: ["name"] },
    { id: "channels", title: "Channels", fields: ["name"] },
  ],
} as const;

function bootWithNavigate(navigate: Record<string, string>, layout: typeof TABS | typeof PLAIN) {
  const feature = defineFeature("app", (r) => {
    r.entity(textEntity("vehicle", ["name"], "Vehicles"));
    r.queryHandler(stubQuery("vehicle:detail", { result: { name: "x" } }));
    r.queryHandler(stubQuery("fleet:summary", { result: { name: "x", vehicleId: "1" } }));
    r.screen({
      id: "vehicle-detail",
      type: "projectionDetail",
      detailFor: "vehicle",
      query: "app:query:vehicle:detail",
      layout,
    });
    r.screen({
      id: "fleet-summary",
      type: "projectionDetail",
      query: "app:query:fleet:summary",
      layout: { sections: [{ title: "Summary", fields: ["name"] }] },
      metrics: [{ field: "name", label: "app.metrics.name", navigate }],
    });
  });
  return () => validateBoot([feature]);
}

const NOT_A_SECTION =
  /metric "name" navigates to tab "unknown", which is not a section id on target screen/;

describe("validateBoot — MetricNavigate.tab (cross-screen)", () => {
  test.each<[string, Record<string, string>, typeof TABS | typeof PLAIN]>([
    ["screen + known tab", { screen: "vehicle-detail", tab: "channels" }, TABS],
    ["screen without tab", { screen: "vehicle-detail" }, PLAIN],
    ["entity with entityId", { entity: "vehicle", entityId: "vehicleId" }, PLAIN],
  ])("%s boots", (_name, navigate, layout) => {
    expect(bootWithNavigate(navigate, layout)).not.toThrow();
  });

  test.each<[string, Record<string, string>, typeof TABS | typeof PLAIN, RegExp]>([
    ["screen + unknown tab", { screen: "vehicle-detail", tab: "unknown" }, TABS, NOT_A_SECTION],
    [
      "entity + unknown tab",
      { entity: "vehicle", entityId: "vehicleId", tab: "unknown" },
      TABS,
      NOT_A_SECTION,
    ],
    [
      "tab on a screen without tabs",
      { screen: "vehicle-detail", tab: "overview" },
      PLAIN,
      /is not a projectionDetail with layout.mode "tabs"/,
    ],
    [
      "unknown screen",
      { screen: "ghost" },
      PLAIN,
      /metric "name".*navigate-target "ghost" does not resolve/,
    ],
    [
      "entity without entityId",
      { entity: "vehicle" },
      PLAIN,
      /metric "name".*needs an explicit "entityId"/,
    ],
  ])("%s throws", (_name, navigate, layout, message) => {
    expect(bootWithNavigate(navigate, layout)).toThrow(message);
  });
});
