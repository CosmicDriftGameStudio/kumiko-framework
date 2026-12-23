import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { BootValidationError } from "../boot-validator/boot-rule.ts";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { stubWrite } from "./boot-fixtures.ts";

type Feature = Parameters<typeof validateBoot>[0][number];

function bootRuleIds(feature: Feature): string[] {
  try {
    validateBoot(withBootValidatorFixture([feature]));
  } catch (e) {
    if (e instanceof BootValidationError) return e.violations.map((v) => v.ruleId);
    throw e;
  }
  return [];
}

function pickForm(fieldName: "plan" | "note"): Feature {
  return defineFeature("shop", (r) => {
    r.writeHandler(stubWrite("pick", { data: null }));
    r.screen({
      id: "pick-form",
      type: "actionForm",
      handler: "shop:write:pick",
      fields: { plan: { type: "select", options: ["a", "b"] }, note: { type: "text" } },
      layout: {
        sections: [{ title: "s", fields: [{ field: fieldName, emptyLabel: "No plan" }] }],
      },
    });
  });
}

describe("validateBoot — emptyLabel", () => {
  test("a select field may set it", () => {
    expect(bootRuleIds(pickForm("plan"))).toEqual([]);
  });

  test("a text field may not", () => {
    expect(bootRuleIds(pickForm("note"))).toEqual(["form/empty-label-field-type"]);
  });
});
