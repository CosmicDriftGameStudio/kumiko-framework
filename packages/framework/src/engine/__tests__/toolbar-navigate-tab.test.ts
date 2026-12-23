import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import {
  listScreen,
  projectionDetail,
  projectionList,
  stubQuery,
  textEntity,
  validateBoot,
} from "./boot-fixtures.ts";

const TWO_TABS = [
  { id: "overview", title: "Overview", fields: ["name"] },
  { id: "channels", title: "Channels", fields: ["name"] },
];

const viewChannels = (tab: string) => ({
  kind: "navigate" as const,
  id: "view-channels",
  label: "app.actions.viewChannels",
  screen: "vehicle-detail",
  tab,
});

const UNKNOWN_TAB =
  /toolbarAction "view-channels".*navigates to tab "unknown", which is not a section id on target screen/;

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];

function appWith(toolbarSource: (r: Registrar) => void, detailTabs = true) {
  return defineFeature("app", (r) => {
    r.queryHandler(stubQuery("vehicle:detail", { result: { name: "x" } }));
    r.screen(
      projectionDetail("vehicle-detail", "app:query:vehicle:detail", [], {
        layout: detailTabs
          ? { mode: "tabs", sections: TWO_TABS }
          : { sections: [{ title: "Overview", fields: ["name"] }] },
      }),
    );
    toolbarSource(r);
  });
}

const entityList = (tab: string) => (r: Registrar) => {
  r.entity(textEntity("car", ["name"]));
  r.screen(listScreen("car-list", "car", ["name"], { toolbarActions: [viewChannels(tab)] }));
};

describe("validateBoot — ToolbarAction.tab", () => {
  test("entityList toolbar navigate + unknown tab throws with the action id", () => {
    expect(() => validateBoot([appWith(entityList("unknown"))])).toThrow(UNKNOWN_TAB);
  });

  test("entityList toolbar navigate + known tab boots cleanly", () => {
    expect(() => validateBoot([appWith(entityList("channels"))])).not.toThrow();
  });

  test("entityList toolbar navigate targeting a non-tabs projectionDetail throws", () => {
    expect(() => validateBoot([appWith(entityList("overview"), false)])).toThrow(
      /is not a projectionDetail with layout.mode "tabs"/,
    );
  });

  test("projectionList toolbar navigate + unknown tab throws", () => {
    const feature = appWith((r) => {
      r.queryHandler(stubQuery("car:list"));
      r.screen(
        projectionList("car-projection-list", "app:query:car:list", ["name"], {
          toolbarActions: [viewChannels("unknown")],
        }),
      );
    });
    expect(() => validateBoot([feature])).toThrow(UNKNOWN_TAB);
  });

  test("relatedList section toolbar navigate + unknown tab throws", () => {
    const feature = appWith((r) => {
      r.queryHandler(stubQuery("lease:detail", { result: { id: "1" } }));
      r.queryHandler(stubQuery("lease:positions"));
      r.screen(
        projectionDetail("lease-detail", "app:query:lease:detail", [], {
          layout: {
            sections: [
              {
                kind: "relatedList",
                title: "Positions",
                query: "app:query:lease:positions",
                columns: ["id"],
                toolbarActions: [viewChannels("unknown")],
              },
            ],
          },
        }),
      );
    });
    expect(() => validateBoot([feature])).toThrow(UNKNOWN_TAB);
  });
});
