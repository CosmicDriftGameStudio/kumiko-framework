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

  test("a collapsible entry with a parent is rejected, a top-level one boots", () => {
    const nested = defineFeature("app", (r) => {
      r.nav({ id: "area", label: "app.nav.area" });
      r.nav({ id: "sub", label: "app.nav.sub", parent: "app:nav:area", collapsible: true });
    });
    expect(() => validateBoot([nested])).toThrow(
      /Nav entry "sub" is collapsible but sets parent "app:nav:area"/,
    );
    const topLevel = defineFeature("app", (r) => {
      r.nav({ id: "area", label: "app.nav.area", collapsible: true });
      r.nav({ id: "sub", label: "app.nav.sub", parent: "app:nav:area" });
    });
    expect(() => validateBoot([topLevel])).not.toThrow();
  });
});
