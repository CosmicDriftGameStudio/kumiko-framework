import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "@cosmicdrift/kumiko-renderer";
import {
  actionFormScreenId,
  entityFromHandlerQn,
  formTargetForProposal,
  isDeleteHandlerQn,
  screenIdForEntity,
  screenIdForProposal,
} from "../screen-for-proposal.ts";

const WRITE_HANDLER_QN = "app:write:thing:do";

const listScreen: EntityListScreenDefinition = {
  id: "thing-list",
  type: "entityList",
  entity: "thing",
  columns: ["name"],
};

const editScreen: EntityEditScreenDefinition = {
  id: "thing-edit",
  type: "entityEdit",
  entity: "thing",
  layout: { sections: [{ columns: 1, fields: ["name"] }] },
};

const actionFormScreen: ActionFormScreenDefinition = {
  id: "thing-do-form",
  type: "actionForm",
  handler: WRITE_HANDLER_QN,
  fields: { name: { type: "text" } },
  layout: { sections: [{ title: "Do it", fields: ["name"] }] },
};

function featureWith(screens: FeatureSchema["screens"]): readonly FeatureSchema[] {
  return [{ featureName: "app", entities: {}, screens }];
}

describe("entityFromHandlerQn", () => {
  test("extracts the entity segment from a 4-part write QN", () => {
    expect(entityFromHandlerQn("app:write:thing:do")).toBe("thing");
  });

  test("returns undefined for a QN with the wrong shape", () => {
    expect(entityFromHandlerQn("app:write:thing")).toBeUndefined();
    expect(entityFromHandlerQn("app:write:thing:do:extra")).toBeUndefined();
  });
});

describe("screenIdForProposal", () => {
  test("prefers the actionForm bound to the exact write handler over an earlier entityList for the same entity", () => {
    const features = featureWith([listScreen, actionFormScreen]);
    expect(screenIdForProposal(features, WRITE_HANDLER_QN)).toBe("thing-do-form");
  });

  test("falls back to the entityEdit screen when no actionForm matches the handler", () => {
    const features = featureWith([listScreen, editScreen]);
    expect(screenIdForProposal(features, WRITE_HANDLER_QN)).toBe("thing-edit");
  });

  test("falls back to the first entity-matching screen when neither an actionForm nor an entityEdit screen exists", () => {
    const features = featureWith([listScreen]);
    expect(screenIdForProposal(features, WRITE_HANDLER_QN)).toBe("thing-list");
  });

  test("returns undefined when nothing matches the handler's entity", () => {
    const features = featureWith([listScreen]);
    expect(screenIdForProposal(features, "app:write:other:do")).toBeUndefined();
  });

  test("returns undefined for a malformed handler QN with no screens to fall back to", () => {
    const features = featureWith([]);
    expect(screenIdForProposal(features, "not-a-qn")).toBeUndefined();
  });
});

describe("formTargetForProposal", () => {
  test("a create proposal opens the entityEdit screen without a record id", () => {
    const features = featureWith([listScreen, editScreen]);
    expect(formTargetForProposal(features, "app:write:thing:create", { name: "x" })).toEqual({
      screenId: "thing-edit",
    });
  });

  test("an update proposal opens the entityEdit screen on the record from input.id", () => {
    const features = featureWith([listScreen, editScreen]);
    expect(formTargetForProposal(features, "app:write:thing:update", { id: "r1" })).toEqual({
      screenId: "thing-edit",
      entityId: "r1",
    });
  });

  test("an update proposal without a record id never lands in a create form", () => {
    const features = featureWith([editScreen]);
    expect(formTargetForProposal(features, "app:write:thing:update", {})).toBeUndefined();
  });

  test("an id that refers to an earlier plan step is no record id", () => {
    const features = featureWith([editScreen]);
    expect(
      formTargetForProposal(features, "app:write:thing:update", { id: "$result:toolu_1" }),
    ).toBeUndefined();
  });

  test("a delete proposal has no form target", () => {
    const features = featureWith([listScreen, editScreen]);
    expect(formTargetForProposal(features, "app:write:thing:delete", { id: "r1" })).toBeUndefined();
  });

  test("the exact actionForm still wins", () => {
    const features = featureWith([editScreen, actionFormScreen]);
    expect(formTargetForProposal(features, WRITE_HANDLER_QN, {})).toEqual({
      screenId: "thing-do-form",
    });
  });
});

describe("isDeleteHandlerQn", () => {
  test("is true only for the delete action of a four-part handler QN", () => {
    expect(isDeleteHandlerQn("app:write:thing:delete")).toBe(true);
    expect(isDeleteHandlerQn("app:write:thing:do")).toBe(false);
    expect(isDeleteHandlerQn("delete")).toBe(false);
  });
});

describe("actionFormScreenId", () => {
  test("finds only the action form bound to this exact handler", () => {
    const features = featureWith([listScreen, editScreen, actionFormScreen]);
    expect(actionFormScreenId(features, WRITE_HANDLER_QN)).toBe("thing-do-form");
    expect(actionFormScreenId(features, "app:write:thing:update")).toBeUndefined();
  });
});

describe("screenIdForEntity", () => {
  test("is the first screen bound to the entity, undefined when none is", () => {
    const features: readonly FeatureSchema[] = [
      { featureName: "app", entities: {}, screens: [listScreen, editScreen] },
    ];
    expect(screenIdForEntity(features, "thing")).toBe("thing-list");
    expect(screenIdForEntity(features, "other")).toBeUndefined();
  });
});
