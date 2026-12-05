import { describe, expect, test } from "bun:test";
import type { FeatureSchema } from "../feature-schema.ts";
import { findEditScreenForEntity, findOwnerFeature } from "../screen-lookup.ts";

const shop: FeatureSchema = {
  featureName: "shop",
  entities: {},
  screens: [
    { id: "list", type: "entityList", entity: "item", columns: [] },
    { id: "detail", type: "entityEdit", entity: "item", layout: { sections: [] } },
  ],
};
const crm: FeatureSchema = {
  featureName: "crm",
  entities: {},
  screens: [{ id: "contact", type: "entityEdit", entity: "contact", layout: { sections: [] } }],
};

describe("findOwnerFeature", () => {
  test("finds the feature by qualified screen name", () => {
    expect(findOwnerFeature([shop, crm], "crm:screen:contact")).toBe(crm);
  });

  test("returns undefined for an unknown screen", () => {
    expect(findOwnerFeature([shop, crm], "shop:screen:missing")).toBeUndefined();
  });
});

describe("findEditScreenForEntity", () => {
  test("picks the entityEdit screen, not the list", () => {
    expect(findEditScreenForEntity([shop, crm], "item")?.id).toBe("detail");
  });

  test("searches across features", () => {
    expect(findEditScreenForEntity([shop, crm], "contact")?.id).toBe("contact");
  });

  test("returns undefined without an edit screen", () => {
    expect(findEditScreenForEntity([shop, crm], "invoice")).toBeUndefined();
  });
});
