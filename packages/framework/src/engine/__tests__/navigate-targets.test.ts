import { expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import { defineFeature } from "../define-feature.ts";
import type { ProjectionDetailScreenDefinition } from "../types/screen.ts";
import {
  editScreen,
  listScreen,
  projectionDetail,
  projectionList,
  stubQuery,
  textEntity,
  validateBoot,
} from "./boot-fixtures.ts";

type Layout = ProjectionDetailScreenDefinition["layout"];
type Target = {
  readonly screen: string;
  readonly tab?: string;
  readonly roles?: readonly string[];
};
type MetricTarget = Target | { readonly entity: string; entityId?: string; tab?: string };

const TAB_SECTIONS = [
  { id: "overview", title: "Overview", fields: ["name"] },
  { id: "channels", title: "Channels", fields: ["name"] },
];
const PLAIN: Layout = { sections: [{ title: "Overview", fields: ["name"] }] };
const TABS: Layout = { mode: "tabs", sections: TAB_SECTIONS };
const FLOW_ABOVE_TABS: Layout = {
  mode: "tabs",
  sections: [
    { id: "flow", title: "Flow", kind: "stepList", field: "name", placement: "above-tabs" },
    ...TAB_SECTIONS,
  ],
};

const action = (target: Target) => ({
  kind: "navigate" as const,
  id: "view-channels",
  label: "app.actions.viewChannels",
  ...target,
});
const overview = (rest: Partial<ProjectionDetailScreenDefinition>) =>
  projectionDetail("source", "app:query:source", ["name"], rest);

// Every place that can navigate, each reduced to one screen.
const editSection = (target: Target) =>
  editScreen("source", "vehicle", [], {
    layout: {
      sections: [
        {
          id: "main",
          title: "Main",
          columns: 1,
          fields: ["name"],
          actions: [{ ...action(target), entityId: "vehicleId" }],
        },
      ],
    },
  });
const listRow = (target: Target) =>
  listScreen("source", "vehicle", ["name"], {
    rowActions: [{ ...action(target), entityId: "id" }],
  });
const listToolbar = (target: Target) =>
  listScreen("source", "vehicle", ["name"], { toolbarActions: [action(target)] });
const projectionToolbar = (target: Target) =>
  projectionList("source", "app:query:source", ["name"], { toolbarActions: [action(target)] });
const relatedToolbar = (target: Target) =>
  overview({
    layout: {
      sections: [
        {
          kind: "relatedList",
          title: "Positions",
          query: "app:query:source",
          columns: ["id"],
          toolbarActions: [action(target)],
        },
      ],
    },
  });
const metric = (navigate: MetricTarget) =>
  overview({ metrics: [{ field: "name", label: "app.metrics.name", navigate }] });
const textLink = (target: Target) => ({
  id: "source",
  type: "dashboard" as const,
  panels: [
    {
      kind: "text" as const,
      id: "hint",
      blocks: [{ kind: "link" as const, text: "app:show", ...target }],
    },
  ],
});

type Source = Parameters<FeatureRegistrar["screen"]>[0];

const booting = (source: Source, layout: Layout) => () =>
  validateBoot([
    defineFeature("app", (r) => {
      r.entity(textEntity("vehicle", ["name"]));
      r.queryHandler(stubQuery("vehicle:detail", { result: {} }));
      r.queryHandler(stubQuery("source"));
      r.screen(
        projectionDetail("vehicle-detail", "app:query:vehicle:detail", [], {
          detailFor: "vehicle",
          layout,
        }),
      );
      r.screen(source);
    }),
    defineFeature("fleet", (r) => {
      r.queryHandler(stubQuery("truck:detail", { result: {} }));
      r.screen(projectionDetail("truck-detail", "fleet:query:truck:detail", [], { layout: TABS }));
    }),
  ]);

const known = { screen: "vehicle-detail", tab: "channels" };
const unknown = { screen: "vehicle-detail", tab: "unknown" };
const flow = { screen: "vehicle-detail", tab: "flow" };
const onPlain = { screen: "vehicle-detail", tab: "overview" };
const foreign = { screen: "fleet:screen:truck-detail" };
const foreignGhost = { screen: "fleet:screen:ghost" };
const vehicle = { entity: "vehicle", entityId: "vehicleId" };

const UNKNOWN_TAB = /navigates to tab "unknown", which is not a section id on target screen/;
const UNKNOWN_TOOLBAR_TAB =
  /toolbarAction "view-channels".*navigates to tab "unknown", which is not a section id on target screen/;
const UNKNOWN_METRIC_TAB =
  /metric "name" navigates to tab "unknown", which is not a section id on target screen/;
const NO_TABS = /is not a projectionDetail with layout.mode "tabs"/;
const NO_REAL_TAB = /a stepList with placement "above-tabs" on target screen .* that is no tab/;
const UNKNOWN_FOREIGN = /navigate-target "fleet:screen:ghost" does not resolve/;

test.each<[string, Source, Layout]>([
  ["edit section action to a tab", editSection(known), TABS],
  ["edit section action to a tab below a step list", editSection(known), FLOW_ABOVE_TABS],
  ["row action to a tab below a step list", listRow(known), FLOW_ABOVE_TABS],
  ["list toolbar to a tab", listToolbar(known), TABS],
  ["list toolbar to a foreign screen", listToolbar(foreign), PLAIN],
  ["metric to a tab", metric(known), TABS],
  ["metric to a screen", metric({ screen: "vehicle-detail" }), PLAIN],
  ["metric to an entity", metric(vehicle), PLAIN],
  ["metric to a foreign screen", metric(foreign), PLAIN],
  ["metric to a foreign tab", metric({ ...foreign, tab: "channels" }), PLAIN],
  ["text link", textLink({ screen: "vehicle-detail", roles: ["TenantAdmin"] }), PLAIN],
])("boots: %s", (_case, source, layout) => {
  expect(booting(source, layout)).not.toThrow();
});

test.each<[string, Source, Layout, RegExp]>([
  ["edit section action, unknown tab", editSection(unknown), TABS, UNKNOWN_TAB],
  ["edit section action, screen without tabs", editSection(onPlain), PLAIN, NO_TABS],
  ["edit section action, step list as tab", editSection(flow), FLOW_ABOVE_TABS, NO_REAL_TAB],
  ["row action, unknown tab", listRow(unknown), TABS, UNKNOWN_TAB],
  ["row action, step list as tab", listRow(flow), FLOW_ABOVE_TABS, NO_REAL_TAB],
  ["list toolbar, unknown tab", listToolbar(unknown), TABS, UNKNOWN_TOOLBAR_TAB],
  ["list toolbar, screen without tabs", listToolbar(onPlain), PLAIN, NO_TABS],
  ["list toolbar, unknown foreign screen", listToolbar(foreignGhost), PLAIN, UNKNOWN_FOREIGN],
  ["projection toolbar, unknown tab", projectionToolbar(unknown), TABS, UNKNOWN_TOOLBAR_TAB],
  ["related list toolbar, unknown tab", relatedToolbar(unknown), TABS, UNKNOWN_TOOLBAR_TAB],
  ["metric, unknown tab", metric(unknown), TABS, UNKNOWN_METRIC_TAB],
  [
    "metric to entity, unknown tab",
    metric({ ...vehicle, tab: "unknown" }),
    TABS,
    UNKNOWN_METRIC_TAB,
  ],
  ["metric, screen without tabs", metric(onPlain), PLAIN, NO_TABS],
  [
    "metric, unknown screen",
    metric({ screen: "ghost" }),
    PLAIN,
    /metric "name".*navigate-target "ghost" does not resolve/,
  ],
  [
    "metric to entity without entityId",
    metric({ entity: "vehicle" }),
    PLAIN,
    /metric "name".*needs an explicit "entityId"/,
  ],
  ["metric, unknown foreign screen", metric(foreignGhost), PLAIN, UNKNOWN_FOREIGN],
  ["metric, unknown foreign tab", metric({ ...foreign, tab: "unknown" }), PLAIN, UNKNOWN_TAB],
  [
    "text link, unknown screen",
    textLink({ screen: "missing" }),
    PLAIN,
    /link block screen "missing" does not resolve to a registered screen/,
  ],
  [
    "text link, empty roles",
    textLink({ screen: "vehicle-detail", roles: [] }),
    PLAIN,
    /empty roles list/,
  ],
])("fails: %s", (_case, source, layout, message) => {
  expect(booting(source, layout)).toThrow(message);
});
