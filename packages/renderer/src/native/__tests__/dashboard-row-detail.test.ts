import { describe, expect, test } from "bun:test";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { rowDetailTargetOf } from "../dashboard-row-detail.ts";

function featuresWith(detail: boolean): FeatureSchema[] {
  return [
    {
      featureName: "ps",
      entities: {},
      screens: [
        { id: "incident-edit", type: "entityEdit", entity: "incident" },
        ...(detail
          ? [{ id: "incident-view", type: "projectionDetail", detailFor: "incident" }]
          : []),
        { id: "overview", type: "dashboard", panels: [] },
      ],
      navs: [],
    } as unknown as FeatureSchema,
  ];
}

describe("rowDetailTargetOf", () => {
  test("a link to an edit screen of an entity with a detail page opens the detail page", () => {
    expect(
      rowDetailTargetOf(
        { screen: "ps:screen:incident-edit", paramField: "params" },
        { params: { entityId: "i-1" } },
        featuresWith(true),
      ),
    ).toEqual({ entity: "incident", id: "i-1" });
  });

  test("a plain id in the param field counts too", () => {
    expect(
      rowDetailTargetOf(
        { screen: "ps:screen:incident-edit", paramField: "id" },
        { id: "i-2" },
        featuresWith(true),
      ),
    ).toEqual({ entity: "incident", id: "i-2" });
  });

  test("the screen named by the row is checked the same way", () => {
    expect(
      rowDetailTargetOf(
        { screenField: "target", paramsField: "params" },
        { target: "ps:screen:incident-edit", params: { entityId: "i-3" } },
        featuresWith(true),
      ),
    ).toEqual({ entity: "incident", id: "i-3" });
  });

  test("without a detail page the link keeps its target", () => {
    expect(
      rowDetailTargetOf(
        { screen: "ps:screen:incident-edit", paramField: "params" },
        { params: { entityId: "i-1" } },
        featuresWith(false),
      ),
    ).toBeUndefined();
  });

  test("a link to another kind of screen keeps its target", () => {
    expect(
      rowDetailTargetOf(
        { screen: "ps:screen:overview", paramField: "params" },
        { params: { entityId: "i-1" } },
        featuresWith(true),
      ),
    ).toBeUndefined();
  });
});
