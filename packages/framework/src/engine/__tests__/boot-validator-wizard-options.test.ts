import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import type { EditLayout, EditSectionSpec } from "../types/screen.ts";
import { stubWrite, validateBoot } from "./boot-fixtures.ts";

const textField = () => createTextField({ personal: false, reason: "test_fixture" });

const featureWith = (layout: EditLayout) =>
  defineFeature("shop", (r) => {
    r.entity(createEntity({ name: "product", fields: { name: textField(), note: textField() } }));
    r.screen({ id: "product-edit", type: "entityEdit", entity: "product", layout });
  });

const actionFormFeature = (layout: EditLayout) =>
  defineFeature("shop", (r) => {
    r.writeHandler(stubWrite("create", { schema: z.object({ name: z.string() }) }));
    r.screen({
      id: "create-form",
      type: "actionForm",
      handler: "shop:write:create",
      fields: { name: textField() },
      layout,
    });
  });

const sections = (first: Partial<EditSectionSpec> = {}): readonly EditSectionSpec[] => [
  { title: "Step 1", fields: ["name"], ...first } as EditSectionSpec,
  { title: "Step 2", fields: ["note"] },
];

const extensionStep = (title: string, extra: Record<string, unknown> = {}): EditSectionSpec =>
  ({
    kind: "extension",
    title,
    component: { react: { __component: "demo-step" } },
    ...extra,
  }) as EditSectionSpec;
const extensionSteps = (first: Record<string, unknown> = {}) => [
  extensionStep("Step 1", first),
  extensionStep("Step 2"),
];

describe("validateBoot: wizard layout options", () => {
  test("valid wizard options boot cleanly", () => {
    const layout: EditLayout = {
      mode: "wizard",
      sections: sections({ summaryField: "name" }),
      wizard: {
        aside: { upNext: true, finishDescription: "shop.finish" },
        saveAndCloseOnCreate: true,
        submitDisabledWhen: { field: "note", eq: "x" },
      },
    };
    expect(() => validateBoot([featureWith(layout)])).not.toThrow();
  });

  const notWizard = /wizard-only layout option but mode is not "wizard"/;

  test.each<[string, EditLayout, RegExp]>([
    [
      "summaryField outside the section",
      { mode: "wizard", sections: sections({ summaryField: "note" }) },
      /summaryField "note", which is not a field of that section/,
    ],
    [
      "submitDisabledWhen on an unknown field",
      {
        mode: "wizard",
        sections: sections(),
        wizard: { submitDisabledWhen: { field: "ghost", eq: 1 } },
      },
      /submitDisabledWhen names field "ghost"/,
    ],
    [
      "wizard options without mode wizard",
      { sections: sections(), wizard: { saveAndCloseOnCreate: true } },
      notWizard,
    ],
    [
      "summaryField without mode wizard",
      { sections: sections({ summaryField: "name" }) },
      notWizard,
    ],
  ])("%s fails boot", (_name, layout, message) => {
    expect(() => validateBoot([featureWith(layout)])).toThrow(message);
  });
});

describe("validateBoot: wizard options on an actionForm with extension steps", () => {
  test("the screen's fields are valid submitDisabledWhen and summaryField names", () => {
    const layout: EditLayout = {
      mode: "wizard",
      sections: extensionSteps({ summaryField: "name", subtitle: "shop.s1", description: "d" }),
      wizard: { submitDisabledWhen: { field: "name", eq: "" } },
    };
    expect(() => validateBoot([actionFormFeature(layout)])).not.toThrow();
  });

  test.each<[string, EditLayout, RegExp]>([
    [
      "an unknown submitDisabledWhen field",
      {
        mode: "wizard",
        sections: extensionSteps(),
        wizard: { submitDisabledWhen: { field: "ghost", eq: "" } },
      },
      /submitDisabledWhen names field "ghost"/,
    ],
    [
      "an extension summaryField outside the screen's fields",
      { mode: "wizard", sections: extensionSteps({ summaryField: "ghost" }) },
      /extension section "Step 1" sets summaryField "ghost"/,
    ],
  ])("%s fails boot", (_name, layout, message) => {
    expect(() => validateBoot([actionFormFeature(layout)])).toThrow(message);
  });
});
