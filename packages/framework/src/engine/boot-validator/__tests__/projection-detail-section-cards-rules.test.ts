// Boot rule: a projectionDetail section `width` needs layout.sectionStyle "cards".
import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { stubQuery } from "../../__tests__/boot-fixtures.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { BootValidationError } from "../boot-rule.ts";

const PRESENTATION_RULE = "projection-detail/presentation-option-invalid";

function ruleIdsOf(features: Parameters<typeof validateBootRaw>[0]): readonly string[] {
  try {
    validateBootRaw(withBootValidatorFixture(features));
  } catch (e) {
    if (e instanceof BootValidationError) return e.violations.map((v) => v.ruleId);
    throw e;
  }
  return [];
}

function detailWith(layout: Record<string, unknown>, screenOptions: Record<string, unknown> = {}) {
  return defineFeature("shop", (r) => {
    r.queryHandler(stubQuery("order:detail", { result: { rows: [] } }));
    r.screen({
      id: "order-detail",
      type: "projectionDetail",
      query: "shop:query:order:detail",
      idParam: "id",
      layout,
      ...screenOptions,
    } as never);
  });
}

describe("projectionDetail section width", () => {
  test("width without sectionStyle cards fails at boot", () => {
    const sections = [{ title: "Facts", fields: ["number"], width: "half" }];
    expect(ruleIdsOf([detailWith({ sections })])).toContain(PRESENTATION_RULE);
  });

  test("a half section that is showOnNarrowOnly fails at boot", () => {
    const sections = [
      { title: "Facts", fields: ["number"], width: "half", showOnNarrowOnly: true },
    ];
    expect(ruleIdsOf([detailWith({ sectionStyle: "cards", sections })])).toContain(
      PRESENTATION_RULE,
    );
  });

  test("sectionStyle cards with photosBeside fails at boot", () => {
    expect(
      ruleIdsOf([
        detailWith(
          { sectionStyle: "cards", sections: [{ title: "Facts", fields: ["number"] }] },
          {
            photosBeside: true,
          },
        ),
      ]),
    ).toContain(PRESENTATION_RULE);
  });

  test("width with sectionStyle cards boots", () => {
    const sections = [{ title: "Facts", fields: ["number"], width: "half" }];
    expect(ruleIdsOf([detailWith({ sectionStyle: "cards", sections })])).not.toContain(
      PRESENTATION_RULE,
    );
  });
});
