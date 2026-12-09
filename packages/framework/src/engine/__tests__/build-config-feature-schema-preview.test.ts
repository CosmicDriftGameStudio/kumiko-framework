import { describe, expect, test } from "bun:test";
import { buildConfigFeatureSchema } from "../build-config-feature-schema.ts";
import { createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";

function featureWithPreview(fieldNames: readonly string[]) {
  return defineFeature("letters", (r) => {
    r.config({
      keys: {
        street: createTenantConfig("text", {
          mask: {
            title: "letters.street",
            preview: {
              title: "letters.preview",
              emptyHint: "letters.preview.empty",
              head: [{ fields: fieldNames }],
            },
          },
        }),
        city: createTenantConfig("text", { mask: { title: "letters.city" } }),
      },
    });
  });
}

describe("config screen preview", () => {
  test("is carried onto the generated screen with the screen's field ids", () => {
    const schema = buildConfigFeatureSchema(
      createRegistry([featureWithPreview(["street", "city"])]),
    );
    const screen = schema.screens.find((s) => s.id === "letters-tenant");
    if (screen?.type !== "configEdit") throw new Error("no configEdit screen");
    expect(screen.preview?.head).toEqual([{ fields: ["street", "city"] }]);
    expect(Object.keys(screen.fields)).toEqual(expect.arrayContaining(["street", "city"]));
  });

  test("a field name that is no key of the screen fails the build with screen and name", () => {
    expect(() =>
      buildConfigFeatureSchema(createRegistry([featureWithPreview(["street", "zip"])])),
    ).toThrow(/screen "letters:letters-\w+".*"zip"/);
  });

  test("a camelCase key name in the preview resolves to the screen's kebab field id", () => {
    const feature = defineFeature("letters", (r) => {
      r.config({
        keys: {
          streetName: createTenantConfig("text", {
            mask: {
              title: "letters.street",
              preview: {
                title: "letters.preview",
                emptyHint: "letters.preview.empty",
                head: [{ fields: ["streetName", "cityName"] }],
              },
            },
          }),
          cityName: createTenantConfig("text", { mask: { title: "letters.city" } }),
        },
      });
    });
    const screen = buildConfigFeatureSchema(createRegistry([feature])).screens.find(
      (s) => s.id === "letters-tenant",
    );
    if (screen?.type !== "configEdit") throw new Error("no configEdit screen");
    expect(screen.preview?.head).toEqual([{ fields: ["street-name", "city-name"] }]);
    expect(Object.keys(screen.fields)).toEqual(
      expect.arrayContaining(["street-name", "city-name"]),
    );
  });

  test("keys of a cross-feature group resolve to the owner-prefixed field id", () => {
    const owner = defineFeature("alpha", (r) => {
      r.config({
        keys: {
          streetName: createTenantConfig("text", {
            group: "shared-letters",
            mask: {
              title: "alpha.street",
              preview: {
                title: "alpha.preview",
                emptyHint: "alpha.preview.empty",
                head: [{ fields: ["streetName", "cityName"] }],
              },
            },
          }),
        },
      });
    });
    const other = defineFeature("beta", (r) => {
      r.config({
        keys: {
          cityName: createTenantConfig("text", {
            group: "shared-letters",
            mask: { title: "beta.city" },
          }),
        },
      });
    });
    const screen = buildConfigFeatureSchema(createRegistry([owner, other])).screens.find(
      (s) => s.id === "shared-letters-tenant",
    );
    if (screen?.type !== "configEdit") throw new Error("no configEdit screen");
    expect(screen.preview?.head).toEqual([{ fields: ["alpha-street-name", "beta-city-name"] }]);
    expect(Object.keys(screen.fields)).toEqual(
      expect.arrayContaining(["alpha-street-name", "beta-city-name"]),
    );
  });
});
