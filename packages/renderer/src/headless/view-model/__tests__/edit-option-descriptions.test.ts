import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { computeEditViewModel } from "../edit.ts";

const entity = {
  fields: {
    stage: {
      type: "select",
      options: ["early", "done"],
      optionDescriptions: { early: "stage.early.description" },
    },
  },
} as unknown as EntityDefinition;

const screen: EntityEditScreenDefinition = {
  id: "insp:screen:stage-edit",
  type: "entityEdit",
  entity: "stage",
  layout: { sections: [{ title: "x", fields: ["stage"] }] },
};

describe("computeEditViewModel optionDescriptions", () => {
  test("a select field carries the translated description of the options that have one", () => {
    const vm = computeEditViewModel({
      screen,
      entity,
      values: {},
      translate: (key) => `t:${key}`,
      featureName: "insp",
      entityId: "e1",
    });
    const section = vm.sections[0];
    if (section?.kind !== "fields") throw new Error("expected a fields section");
    expect(section.fields[0]?.optionDescriptions).toEqual({ early: "t:stage.early.description" });
  });
});
