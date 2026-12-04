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
});
