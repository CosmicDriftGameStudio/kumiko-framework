import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { listScreen, stubQuery, textEntity, validateBoot } from "./boot-fixtures.ts";

function buildFeature(options: {
  readonly detailTabs: boolean;
  readonly tab: string;
  readonly aboveTabsFlow?: boolean;
  readonly via: "entityEditSection" | "entityListRowAction";
}) {
  return defineFeature("app", (r) => {
    r.entity(textEntity("vehicle", ["name"]));
    r.queryHandler(stubQuery("vehicle:detail", { result: { name: "x" } }));
    r.screen({
      id: "vehicle-detail",
      type: "projectionDetail",
      query: "app:query:vehicle:detail",
      layout: options.detailTabs
        ? {
            mode: "tabs",
            sections: [
              ...(options.aboveTabsFlow === true
                ? [
                    {
                      id: "flow",
                      title: "Flow",
                      kind: "stepList" as const,
                      field: "name",
                      placement: "above-tabs" as const,
                    },
                  ]
                : []),
              { id: "overview", title: "Overview", fields: ["name"] },
              { id: "channels", title: "Channels", fields: ["name"] },
            ],
          }
        : { sections: [{ title: "Overview", fields: ["name"] }] },
    });
    const navigateAction = {
      kind: "navigate" as const,
      id: "view-channels",
      label: "app.actions.viewChannels",
      screen: "vehicle-detail",
      tab: options.tab,
    };
    if (options.via === "entityEditSection") {
      r.screen({
        id: "vehicle-edit",
        type: "entityEdit",
        entity: "vehicle",
        layout: {
          sections: [
            {
              id: "main",
              title: "Main",
              columns: 1,
              fields: ["name"],
              actions: [{ ...navigateAction, entityId: "vehicleId" }],
            },
          ],
        },
      });
    } else {
      r.screen(listScreen("vehicle-list", "vehicle", ["name"], { rowActions: [navigateAction] }));
    }
  });
}

describe("validateBoot — RowActionNavigate.tab", () => {
  test("entityEdit section action navigates to a known tab boots cleanly", () => {
    const feature = buildFeature({ detailTabs: true, tab: "channels", via: "entityEditSection" });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("entityEdit section action navigates to an unknown tab throws", () => {
    const feature = buildFeature({ detailTabs: true, tab: "unknown", via: "entityEditSection" });
    expect(() => validateBoot([feature])).toThrow(
      /navigates to tab "unknown", which is not a section id on target screen/,
    );
  });

  test("entityEdit section action navigating to a non-tabs projectionDetail throws", () => {
    const feature = buildFeature({ detailTabs: false, tab: "overview", via: "entityEditSection" });
    expect(() => validateBoot([feature])).toThrow(
      /is not a projectionDetail with layout.mode "tabs"/,
    );
  });

  test("entityList rowAction navigating to an unknown tab throws (central resolution path)", () => {
    const feature = buildFeature({
      detailTabs: true,
      tab: "unknown",
      via: "entityListRowAction",
    });
    expect(() => validateBoot([feature])).toThrow(
      /navigates to tab "unknown", which is not a section id on target screen/,
    );
  });

  test("navigating to an above-tabs stepList throws, a real tab on the same screen boots", () => {
    for (const via of ["entityEditSection", "entityListRowAction"] as const) {
      expect(() =>
        validateBoot([buildFeature({ detailTabs: true, tab: "flow", via, aboveTabsFlow: true })]),
      ).toThrow(/a stepList with placement "above-tabs" on target screen .* that is no tab/);
      expect(() =>
        validateBoot([
          buildFeature({ detailTabs: true, tab: "channels", via, aboveTabsFlow: true }),
        ]),
      ).not.toThrow();
    }
  });
});
