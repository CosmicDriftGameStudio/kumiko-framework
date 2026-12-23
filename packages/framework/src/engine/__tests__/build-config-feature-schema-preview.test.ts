import { describe, expect, test } from "bun:test";
import { buildConfigFeatureSchema } from "../build-config-feature-schema.ts";
import { createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";

type ConfigKey = ReturnType<typeof createTenantConfig>;

const previewKey = (
  title: string,
  fields: readonly string[],
  rest: { readonly group?: string; readonly previewTitle?: string } = {},
): ConfigKey => {
  const previewTitle = rest.previewTitle ?? "letters.preview";
  return createTenantConfig("text", {
    ...(rest.group && { group: rest.group }),
    mask: {
      title,
      preview: { title: previewTitle, emptyHint: `${previewTitle}.empty`, head: [{ fields }] },
    },
  });
};

const plainKey = (title: string, group?: string): ConfigKey =>
  createTenantConfig("text", { ...(group && { group }), mask: { title } });

const letters = (keys: Record<string, ConfigKey>) =>
  defineFeature("letters", (r) => {
    r.config({ keys });
  });

const featureWithPreview = (fieldNames: readonly string[]) =>
  letters({
    street: previewKey("letters.street", fieldNames),
    city: plainKey("letters.city"),
  });

function configScreen(id: string, ...features: ReturnType<typeof defineFeature>[]) {
  const screen = buildConfigFeatureSchema(createRegistry(features)).screens.find(
    (s) => s.id === id,
  );
  if (screen?.type !== "configEdit") throw new Error("no configEdit screen");
  return screen;
}

describe("config screen preview", () => {
  test("is carried onto the generated screen with the screen's field ids", () => {
    const screen = configScreen("letters-tenant", featureWithPreview(["street", "city"]));
    expect(screen.preview?.head).toEqual([{ fields: ["street", "city"] }]);
    expect(Object.keys(screen.fields)).toEqual(expect.arrayContaining(["street", "city"]));
  });

  test("a field name that is no key of the screen fails the build with screen and name", () => {
    expect(() =>
      buildConfigFeatureSchema(createRegistry([featureWithPreview(["street", "zip"])])),
    ).toThrow(/screen "letters:letters-\w+".*"zip"/);
  });

  test("a camelCase key name in the preview resolves to the screen's kebab field id", () => {
    const feature = letters({
      streetName: previewKey("letters.street", ["streetName", "cityName"]),
      cityName: plainKey("letters.city"),
    });
    const screen = configScreen("letters-tenant", feature);
    expect(screen.preview?.head).toEqual([{ fields: ["street-name", "city-name"] }]);
    expect(Object.keys(screen.fields)).toEqual(
      expect.arrayContaining(["street-name", "city-name"]),
    );
  });

  test("keys of a cross-feature group resolve to the owner-prefixed field id", () => {
    const owner = defineFeature("alpha", (r) => {
      r.config({
        keys: {
          streetName: previewKey("alpha.street", ["streetName", "cityName"], {
            group: "shared-letters",
            previewTitle: "alpha.preview",
          }),
        },
      });
    });
    const other = defineFeature("beta", (r) => {
      r.config({ keys: { cityName: plainKey("beta.city", "shared-letters") } });
    });
    const screen = configScreen("shared-letters-tenant", owner, other);
    expect(screen.preview?.head).toEqual([{ fields: ["alpha-street-name", "beta-city-name"] }]);
    expect(Object.keys(screen.fields)).toEqual(
      expect.arrayContaining(["alpha-street-name", "beta-city-name"]),
    );
  });
});
