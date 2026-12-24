import { describe, expect, test } from "bun:test";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import type { FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import { booting } from "../../__tests__/boot-fixtures.ts";
import { plaintextLongText, plaintextText } from "../../__tests__/plaintext-fields.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createFilesField,
  createImageField,
  createImagesField,
  createMultiSelectField,
} from "../../factories.ts";
import { validateFieldConditions } from "../field-conditions.ts";

const plaintext = { personal: false, reason: "test_fixture" } as const;

const bootingField = (name: string, field: FieldDefinition) =>
  booting("docs", (r) => {
    r.entity(createEntity({ name: "doc", fields: { [name]: field } }));
  });

describe("file accept entries", () => {
  const validating = (name: string, field: FieldDefinition) => () => {
    const feature = defineFeature("docs", (r) => {
      r.entity(createEntity({ name: "doc", fields: { [name]: field } }));
    });
    validateFieldConditions(feature);
  };
  const image = (...accept: string[]) =>
    validating("cover", createImageField({ accept, ...plaintext }));
  const embeddedFiles = (...accept: string[]) =>
    validating("rows", createEmbeddedListField({ scans: { type: "files", accept } }));

  test("bare lower-case extensions pass, top-level and embedded", () => {
    expect(image("png", "jpg")).not.toThrow();
    expect(embeddedFiles("pdf")).not.toThrow();
  });

  test.each([".pdf", "application/pdf", "image/*", "*", "PDF", ""])("%p is rejected", (entry) => {
    expect(image(entry)).toThrow(/accept/);
  });

  test.each<[string, () => void, RegExp]>([
    [
      "names the entry and its corrected form",
      image(".pdf"),
      /accept entry "\.pdf".*use "pdf" instead of "\.pdf" or "application\/pdf"/,
    ],
    [
      "names an embedded sub-field",
      embeddedFiles("application/pdf"),
      /"rows" on entity "doc"\.scans has accept entry "application\/pdf"/,
    ],
    [
      "covers files fields",
      validating("attachments", createFilesField({ accept: ["*.pdf"] })),
      /accept entry "\*\.pdf"/,
    ],
  ])("the message %s", (_name, validate, message) => {
    expect(validate).toThrow(message);
  });
});

describe("image variants", () => {
  type Variants = NonNullable<Parameters<typeof createImageField>[0]>["variants"];
  const avatar = (variants: Variants) => bootingField("avatar", createImageField({ variants }));
  const thumb = (spec: NonNullable<Variants>[string]) => avatar({ thumb: spec });
  const maxEdge = 200;

  test.each<[string, () => void]>([
    ["a full variant", thumb({ fit: "cover", size: { width: 512, height: 512 }, format: "webp" })],
    ["only a format", thumb({ format: "webp" })],
    ["a blur", thumb({ maxEdge, blur: 8 })],
    [
      "a blurRegion",
      thumb({ maxEdge, blurRegions: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }] }),
    ],
  ])("accepts %s", async (_name, boot) => {
    await withEnv({ FILE_STORAGE_PROVIDER: "local" }, () => {
      expect(boot).not.toThrow();
    });
  });

  test.each<[string, () => void, RegExp]>([
    ["size with maxEdge", thumb({ size: { width: 100, height: 100 }, maxEdge }), /both/],
    ["a slash in the name", avatar({ "a/b": { maxEdge } }), /must match/],
    [
      "a slash in the name on an images field",
      bootingField("gallery", createImagesField({ variants: { "a/b": { maxEdge } } })),
      /must match/,
    ],
    ["maxEdge 0", thumb({ maxEdge: 0 }), /maxEdge/],
    ["maxEdge beyond the limit", thumb({ maxEdge: 100000 }), /maxEdge/],
    ["size beyond the limit", thumb({ size: { width: 100000, height: 100000 } }), /size/],
    ["quality 101", thumb({ maxEdge, quality: 101 }), /quality/],
    ["a negative blur", thumb({ maxEdge, blur: -5 }), /blur/],
    ["a blur beyond the renderer's sigma", thumb({ maxEdge, blur: 100000 }), /blur/],
    [
      "a blurRegion outside the unit square",
      thumb({ maxEdge, blurRegions: [{ x: -0.3, y: 0, width: 0.99, height: 0 }] }),
      /blurRegions/,
    ],
  ])("rejects %s", (_name, boot, message) => {
    expect(boot).toThrow(message);
  });
});

describe("multiSelect", () => {
  type Options = Parameters<typeof createMultiSelectField>[0];
  const tags = (options: Options) => bootingField("tags", createMultiSelectField(options));
  const options = ["a", "b", "c"] as const;
  const display = "checkboxes" as const;

  test.each<[string, () => void]>([
    ["options", tags({ options })],
    ["a default out of the options", tags({ options, default: ["a", "c"] })],
    ["checkboxes with columns and maxRows", tags({ options, display, columns: 2, maxRows: 3 })],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  // @cast-boundary test — simulates JS/JSON input outside the 1|2|3|4 union
  const checkboxColumns = (columns: number) =>
    tags({ options, display, columns: columns as never });

  test.each<[string, () => void, RegExp]>([
    // The factory's generic widens `[]` to `never[]`, so the cast keeps the empty case typed.
    ["empty options", tags({ options: [] as readonly string[] }), /empty options/],
    ["a foreign default", tags({ options, default: ["x"] as never }), /not a valid option/],
    ["columns without checkboxes", tags({ options, columns: 2 }), /columns.*display.*checkboxes/],
    [
      "columns on a dropdown",
      tags({ options, display: "dropdown", columns: 2 }),
      /columns.*display.*checkboxes/,
    ],
    ["maxRows without checkboxes", tags({ options, maxRows: 3 }), /maxRows.*display.*checkboxes/],
    ["maxRows 0", tags({ options, display, maxRows: 0 }), /invalid maxRows/],
    ["maxRows 1.5", tags({ options, display, maxRows: 1.5 }), /invalid maxRows/],
    ["0 columns", checkboxColumns(0), /invalid columns "0" — must be 1, 2, 3, 4/],
    ["5 columns", checkboxColumns(5), /invalid columns "5" — must be 1, 2, 3, 4/],
  ])("rejects %s", (_name, boot, message) => {
    expect(boot).toThrow(message);
  });
});

// The search index knows no field access, so a hit would reveal a restricted value.
describe("searchable with a restricted access.read", () => {
  const adminsOnly = { access: { read: ["Admin"] } };
  const text = { ...plaintextText, searchable: true };
  const longText = { ...plaintextLongText, searchable: true };
  const embedded = (body: typeof plaintextText, parent = {}) =>
    createEmbeddedField({ body }, { ...plaintext, ...parent });

  test.each<[string, FieldDefinition]>([
    ["a text without access.read", text],
    ["a text with an empty access.read", { ...text, access: { read: [] } }],
    ["a longText without access.read", longText],
    ["a restricted text that is not searchable", { ...plaintextText, ...adminsOnly }],
    ["an embedded sub-field without access.read", embedded(text)],
  ])("accepts %s", (_name, field) => {
    expect(bootingField("secret", field)).not.toThrow();
  });

  test.each<[string, FieldDefinition, RegExp]>([
    [
      "a text",
      { ...text, ...adminsOnly },
      /secret.*cannot be searchable with a restricted access\.read/i,
    ],
    [
      "a longText",
      { ...longText, ...adminsOnly },
      /secret.*cannot be searchable with a restricted access\.read/i,
    ],
    [
      "an embedded sub-field",
      embedded({ ...text, ...adminsOnly }),
      /secret\.body.*cannot be searchable with a restricted access\.read/i,
    ],
    [
      "an embedded sub-field under a restricted parent",
      embedded(text, adminsOnly),
      /secret\.body.*cannot be searchable with a restricted access\.read/i,
    ],
  ])("rejects %s", (_name, field, message) => {
    expect(bootingField("secret", field)).toThrow(message);
  });
});
