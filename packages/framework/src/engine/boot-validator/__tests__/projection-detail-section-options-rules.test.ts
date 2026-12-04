// Boot rules: stackWithPrevious, relatedList row display options, steps.placement.
import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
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
    r.queryHandler({
      name: "order:detail",
      schema: z.object({}),
      handler: async () => ({ rows: [] }),
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    });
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

const facts = { id: "facts", title: "Facts", fields: ["number"] };
const hints = {
  id: "hints",
  kind: "relatedList",
  title: "Hints",
  query: "shop:query:order:detail",
  columns: [{ field: "name" }],
};

describe("stackWithPrevious", () => {
  test("without sectionStyle cards fails", () => {
    const sections = [facts, { ...facts, id: "more", stackWithPrevious: true }];
    expect(ruleIdsOf([detailWith({ sections })])).toContain(PRESENTATION_RULE);
  });

  test("on the first section fails", () => {
    const sections = [{ ...facts, stackWithPrevious: true }];
    expect(ruleIdsOf([detailWith({ sectionStyle: "cards", sections })])).toContain(
      PRESENTATION_RULE,
    );
  });
});

describe("relatedList row display", () => {
  test('display "textBlocks" without valueField fails', () => {
    const sections = [{ ...hints, display: "textBlocks" }];
    expect(ruleIdsOf([detailWith({ sections })])).toContain(PRESENTATION_RULE);
  });

  test.each(["titleField", "metaField", "valueField"])(
    "textBlocks %s that is not a column fails",
    (option) => {
      const sections = [{ ...hints, display: "textBlocks", valueField: "name", [option]: "typo" }];
      expect(ruleIdsOf([detailWith({ sections })])).toContain(PRESENTATION_RULE);
    },
  );

  test("headerProgress.field that is not a column fails", () => {
    const sections = [{ ...hints, headerProgress: { field: "typo", equals: true } }];
    expect(ruleIdsOf([detailWith({ sections })])).toContain(PRESENTATION_RULE);
  });

  test("textBlocks fields that are columns pass", () => {
    const sections = [{ ...hints, display: "textBlocks", valueField: "name" }];
    expect(ruleIdsOf([detailWith({ sections })])).toEqual([]);
  });

  test("valueField without display textBlocks fails", () => {
    const sections = [{ ...hints, valueField: "body" }];
    expect(ruleIdsOf([detailWith({ sections })])).toContain(PRESENTATION_RULE);
  });

  test("photoGrid with both image sources fails", () => {
    const sections = [{ ...hints, photoGrid: { imageField: "file", imageUrlField: "url" } }];
    expect(ruleIdsOf([detailWith({ sections })])).toContain(PRESENTATION_RULE);
  });
});

describe("steps.placement", () => {
  test("without tabs mode fails", () => {
    const screenOptions = { steps: { field: "steps", placement: { tab: "facts" } } };
    expect(ruleIdsOf([detailWith({ sections: [facts] }, screenOptions)])).toContain(
      PRESENTATION_RULE,
    );
  });

  test("naming an unknown tab fails", () => {
    const screenOptions = { steps: { field: "steps", placement: { tab: "nope" } } };
    expect(
      ruleIdsOf([
        detailWith(
          { mode: "tabs", sections: [facts, { ...facts, id: "more", title: "More" }] },
          screenOptions,
        ),
      ]),
    ).toContain(PRESENTATION_RULE);
  });
});
