import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

describe("validateBoot — nav collapsedByDefault", () => {
  test("collapsedByDefault without collapsible is rejected", () => {
    const feature = defineFeature("app", (r) => {
      r.nav({ id: "area", label: "app.nav.area", collapsedByDefault: true });
    });
    expect(() => validateBoot([feature])).toThrow(/collapsedByDefault without collapsible/);
  });

  test("together with collapsible it boots", () => {
    const feature = defineFeature("app", (r) => {
      r.nav({ id: "area", label: "app.nav.area", collapsible: true, collapsedByDefault: true });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});
