import { describe, expect, test } from "bun:test";
import type { EntityListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { createTargetsOf, isHeaderPromotedAction } from "../create-targets.ts";
import type { FeatureSchema } from "../feature-schema.ts";

const form = { id: "open-form", type: "actionForm" } as const;
const feature = {
  featureName: "ops",
  entities: {},
  screens: [form],
  navs: [],
} as unknown as FeatureSchema;

const list: EntityListScreenDefinition = {
  id: "open-list",
  type: "entityList",
  entity: "incident",
  columns: ["title"],
  createScreen: "incident-edit",
  createLabel: "New incident",
  toolbarActions: [
    { kind: "navigate", id: "open", label: "Open", screen: "open-form", style: "primary" },
    { kind: "navigate", id: "other", label: "Other", screen: "open-form" },
  ],
};

describe("createTargetsOf", () => {
  test("lists the create screen, then primary navigate actions", () => {
    expect(createTargetsOf(list, feature, [feature], undefined)).toEqual([
      { screenId: "incident-edit", label: "New incident" },
      { screenId: "open-form", label: "Open" },
    ]);
  });

  test("a create screen carries the list's createCap", () => {
    const capped = { ...list, createCap: "incidents" };
    expect(createTargetsOf(capped, feature, [feature], undefined)[0]).toEqual({
      screenId: "incident-edit",
      label: "New incident",
      createCap: "incidents",
    });
  });

  test("placement header takes every navigate action; allowCreate false drops the create screen", () => {
    const header = { ...list, allowCreate: false, toolbarActionsPlacement: "header" } as const;
    expect(
      createTargetsOf(header, feature, [feature], undefined).map((t) => t.label),
    ).toStrictEqual(["Open", "Other"]);
  });
});

describe("createTargetsOf gated actions", () => {
  test("actions with visibleWhen or a disabled lock stay out of the plus menu", () => {
    const gated: EntityListScreenDefinition = {
      ...list,
      allowCreate: false,
      toolbarActions: [
        {
          kind: "navigate",
          id: "hidden",
          label: "Hidden",
          screen: "open-form",
          style: "primary",
          visibleWhen: { query: "ops:query:gate", field: "show", eq: true },
        },
        {
          kind: "navigate",
          id: "locked",
          label: "Locked",
          screen: "open-form",
          style: "primary",
          disabled: true,
        },
        {
          kind: "navigate",
          id: "gated-lock",
          label: "Gated lock",
          screen: "open-form",
          style: "primary",
          disabled: { query: "ops:query:gate", field: "show", eq: true },
        },
        { kind: "navigate", id: "plain", label: "Plain", screen: "open-form", style: "primary" },
      ],
    };
    expect(createTargetsOf(gated, feature, [feature], undefined).map((t) => t.label)).toStrictEqual(
      ["Plain"],
    );
  });
});

describe("isHeaderPromotedAction", () => {
  test("primary or explicit header placement", () => {
    expect(isHeaderPromotedAction("primary", undefined)).toBe(true);
    expect(isHeaderPromotedAction(undefined, "header")).toBe(true);
    expect(isHeaderPromotedAction("secondary", undefined)).toBe(false);
  });
});
