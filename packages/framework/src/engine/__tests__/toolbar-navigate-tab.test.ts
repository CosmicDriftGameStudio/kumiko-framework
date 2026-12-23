import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { listScreen, stubQuery, textEntity, validateBoot } from "./boot-fixtures.ts";

describe("validateBoot — ToolbarAction.tab", () => {
  test("entityList toolbar navigate + unknown tab throws with the action id", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("vehicle:detail", { result: { name: "x" } }));
      r.screen({
        id: "vehicle-detail",
        type: "projectionDetail",
        query: "app:query:vehicle:detail",
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", fields: ["name"] },
            { id: "channels", title: "Channels", fields: ["name"] },
          ],
        },
      });
      r.entity(textEntity("car", ["name"]));
      r.screen(
        listScreen("car-list", "car", ["name"], {
          toolbarActions: [
            {
              kind: "navigate",
              id: "view-channels",
              label: "app.actions.viewChannels",
              screen: "vehicle-detail",
              tab: "unknown",
            },
          ],
        }),
      );
    });
    expect(() => validateBoot([feature])).toThrow(
      /toolbarAction "view-channels".*navigates to tab "unknown", which is not a section id on target screen/,
    );
  });

  test("entityList toolbar navigate + known tab boots cleanly", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("vehicle:detail", { result: { name: "x" } }));
      r.screen({
        id: "vehicle-detail",
        type: "projectionDetail",
        query: "app:query:vehicle:detail",
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", fields: ["name"] },
            { id: "channels", title: "Channels", fields: ["name"] },
          ],
        },
      });
      r.entity(textEntity("car", ["name"]));
      r.screen(
        listScreen("car-list", "car", ["name"], {
          toolbarActions: [
            {
              kind: "navigate",
              id: "view-channels",
              label: "app.actions.viewChannels",
              screen: "vehicle-detail",
              tab: "channels",
            },
          ],
        }),
      );
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("entityList toolbar navigate targeting a non-tabs projectionDetail throws", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("vehicle:detail", { result: { name: "x" } }));
      r.screen({
        id: "vehicle-detail",
        type: "projectionDetail",
        query: "app:query:vehicle:detail",
        layout: { sections: [{ title: "Overview", fields: ["name"] }] },
      });
      r.entity(textEntity("car", ["name"]));
      r.screen(
        listScreen("car-list", "car", ["name"], {
          toolbarActions: [
            {
              kind: "navigate",
              id: "view-channels",
              label: "app.actions.viewChannels",
              screen: "vehicle-detail",
              tab: "overview",
            },
          ],
        }),
      );
    });
    expect(() => validateBoot([feature])).toThrow(
      /is not a projectionDetail with layout.mode "tabs"/,
    );
  });

  test("projectionList toolbar navigate + unknown tab throws", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("vehicle:detail", { result: { name: "x" } }));
      r.screen({
        id: "vehicle-detail",
        type: "projectionDetail",
        query: "app:query:vehicle:detail",
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", fields: ["name"] },
            { id: "channels", title: "Channels", fields: ["name"] },
          ],
        },
      });
      r.queryHandler(stubQuery("car:list"));
      r.screen({
        id: "car-projection-list",
        type: "projectionList",
        query: "app:query:car:list",
        columns: ["name"],
        toolbarActions: [
          {
            kind: "navigate",
            id: "view-channels",
            label: "app.actions.viewChannels",
            screen: "vehicle-detail",
            tab: "unknown",
          },
        ],
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /toolbarAction "view-channels".*navigates to tab "unknown", which is not a section id on target screen/,
    );
  });

  test("relatedList section toolbar navigate + unknown tab throws", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("vehicle:detail", { result: { name: "x" } }));
      r.screen({
        id: "vehicle-detail",
        type: "projectionDetail",
        query: "app:query:vehicle:detail",
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", fields: ["name"] },
            { id: "channels", title: "Channels", fields: ["name"] },
          ],
        },
      });
      r.queryHandler(stubQuery("lease:detail", { result: { id: "1" } }));
      r.queryHandler(stubQuery("lease:positions"));
      r.screen({
        id: "lease-detail",
        type: "projectionDetail",
        query: "app:query:lease:detail",
        layout: {
          sections: [
            {
              kind: "relatedList",
              title: "Positions",
              query: "app:query:lease:positions",
              columns: ["id"],
              toolbarActions: [
                {
                  kind: "navigate",
                  id: "view-channels",
                  label: "app.actions.viewChannels",
                  screen: "vehicle-detail",
                  tab: "unknown",
                },
              ],
            },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /toolbarAction "view-channels".*navigates to tab "unknown", which is not a section id on target screen/,
    );
  });
});
