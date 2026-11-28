import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { SelectFieldDef } from "@cosmicdrift/kumiko-types/fields";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

function planFeature(plan: Omit<SelectFieldDef, "type">) {
  return defineFeature("billing-demo", (r) => {
    r.entity({
      name: "subscription",
      fields: { plan: { type: "select", ...plan } },
    });
  });
}

const base = { options: ["free", "pro"] } as const;

describe("validateBoot — select radioVariant", () => {
  test("radioVariant card with display radio boots", () => {
    const feature = planFeature({ ...base, display: "radio", radioVariant: "card" });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("radioVariant without display throws", () => {
    const feature = planFeature({ ...base, radioVariant: "card" });
    expect(() => validateBoot([feature])).toThrow(/radioVariant "card" without display: "radio"/);
  });

  test("radioVariant with display dropdown throws", () => {
    const feature = planFeature({ ...base, display: "dropdown", radioVariant: "card" });
    expect(() => validateBoot([feature])).toThrow(/radioVariant "card" without display: "radio"/);
  });
});
