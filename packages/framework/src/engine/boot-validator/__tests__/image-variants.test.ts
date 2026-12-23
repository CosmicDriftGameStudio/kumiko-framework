import { describe, expect, test } from "bun:test";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import type { FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import { booting } from "../../__tests__/boot-fixtures.ts";
import { createEntity, createImageField, createImagesField } from "../../factories.ts";

type Variants = NonNullable<Parameters<typeof createImageField>[0]>["variants"];

const bootingPerson = (fields: Record<string, FieldDefinition>) =>
  booting("profile", (r) => {
    r.entity(createEntity({ name: "person", fields }));
  });
const avatar = (variants: Variants) => ({ avatar: createImageField({ variants }) });

describe("image variants", () => {
  test.each<[string, Variants]>([
    [
      "a valid variant spec",
      { profile: { fit: "cover", size: { width: 512, height: 512 }, format: "webp" } },
    ],
    ["only `format` (no size/maxEdge required)", { web: { format: "webp" } }],
    ["a valid blur", { thumb: { maxEdge: 200, blur: 8 } }],
    [
      "a valid blurRegion",
      { thumb: { maxEdge: 200, blurRegions: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }] } },
    ],
  ])("accepts %s", async (_case, variants) => {
    await withEnv({ FILE_STORAGE_PROVIDER: "local" }, () => {
      expect(bootingPerson(avatar(variants))).not.toThrow();
    });
  });

  test.each<[string, Record<string, FieldDefinition>, RegExp]>([
    [
      "both `size` and `maxEdge`",
      avatar({ both: { size: { width: 100, height: 100 }, maxEdge: 200 } }),
      /both/,
    ],
    ["a variant name containing a slash", avatar({ "a/b": { maxEdge: 200 } }), /must match/],
    ["maxEdge: 0", avatar({ thumb: { maxEdge: 0 } }), /maxEdge/],
    ["quality: 101", avatar({ thumb: { maxEdge: 200, quality: 101 } }), /quality/],
    [
      "a slash name on an `images` (multi) field",
      { gallery: createImagesField({ variants: { "a/b": { maxEdge: 200 } } }) },
      /must match/,
    ],
    [
      "size beyond the max variant edge",
      avatar({ huge: { size: { width: 100000, height: 100000 } } }),
      /size/,
    ],
    ["maxEdge beyond the max variant edge", avatar({ huge: { maxEdge: 100000 } }), /maxEdge/],
    ["a negative blur", avatar({ thumb: { maxEdge: 200, blur: -5 } }), /blur/],
    [
      "a blur far beyond the renderer's sigma",
      avatar({ thumb: { maxEdge: 200, blur: 100000 } }),
      /blur/,
    ],
    [
      "a blurRegion that overflows the unit square",
      avatar({ thumb: { maxEdge: 200, blurRegions: [{ x: -0.3, y: 0, width: 0.99, height: 0 }] } }),
      /blurRegions/,
    ],
  ])("rejects %s", (_case, fields, error) => {
    expect(bootingPerson(fields)).toThrow(error);
  });
});
