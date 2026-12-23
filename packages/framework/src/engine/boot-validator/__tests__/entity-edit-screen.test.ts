import { describe, expect, test } from "bun:test";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import type { EntityEditScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import { listScreen, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createFilesField,
  createImagesField,
  createJsonbField,
  createMultiSelectField,
  createTextField,
} from "../../factories.ts";

// A missing react/native marker would render the extension slot empty at runtime.
describe("entityEdit extension section", () => {
  function makeFeature(component: unknown) {
    return defineFeature("shop", (r) => {
      r.entity(textEntity("product", ["name"]));
      r.screen({
        id: "product-edit",
        type: "entityEdit",
        entity: "product",
        layout: {
          sections: [{ kind: "extension", title: "Custom Fields", component: component as never }],
        },
      });
    });
  }

  test("extension section without a react/native component → throws", () => {
    expect(() => validateBoot([makeFeature({})])).toThrow(
      /extension section "Custom Fields" has no component — declare a react\/native component marker/,
    );
  });

  test.each(["react", "native"])("extension section with a %s component → no throw", (platform) => {
    expect(() => validateBoot([makeFeature({ [platform]: "CustomFieldsPanel" })])).not.toThrow();
  });
});

describe("entityEdit wizard mode", () => {
  function makeFeature(
    sections: readonly { readonly title?: string; readonly fields: readonly string[] }[],
    mode?: "single" | "wizard",
  ) {
    return defineFeature("shop", (r) => {
      r.entity(textEntity("product", ["name", "sku"]));
      r.screen({
        id: "product-edit",
        type: "entityEdit",
        entity: "product",
        layout: { sections: sections as never, ...(mode !== undefined && { mode }) },
      });
    });
  }
  const step1 = { title: "Step 1", fields: ["name"] };

  test("mode: wizard with only 1 section → throws", () => {
    expect(() => validateBoot([makeFeature([step1], "wizard")])).toThrow(
      /mode: "wizard" but only 1 section\(s\)/,
    );
  });

  test("mode: wizard with a section without a title → throws", () => {
    expect(() => validateBoot([makeFeature([step1, { fields: ["sku"] }], "wizard")])).toThrow(
      /sections\[1\] has no title/,
    );
  });

  test("mode: wizard with >= 2 titled sections → no throw", () => {
    const step2 = { title: "Step 2", fields: ["sku"] };
    expect(() => validateBoot([makeFeature([step1, step2], "wizard")])).not.toThrow();
  });

  test("mode omitted (default 'single') keeps the existing layout valid → no throw", () => {
    expect(() =>
      validateBoot([makeFeature([{ title: "Details", fields: ["name", "sku"] }])]),
    ).not.toThrow();
  });
});

// Post-save navigation target, validated like actionForm's redirect.
describe("entityEdit redirect", () => {
  function makeFeature(
    redirect?: EntityEditScreenDefinition["redirect"],
    extraScreens: readonly string[] = [],
    listScreens: readonly string[] = [],
  ) {
    return defineFeature("shop", (r) => {
      r.entity(textEntity("product", ["name", "sku"]));
      for (const list of listScreens) r.screen(listScreen(list, "product", [{ field: "name" }]));
      r.screen({
        id: "product-edit",
        type: "entityEdit",
        entity: "product",
        layout: { sections: [{ fields: ["name", "sku"] }] },
        ...(redirect !== undefined && { redirect }),
      });
      for (const extra of extraScreens) {
        r.screen({ id: extra, type: "custom", renderer: { react: "stub" } });
      }
    });
  }
  const statements = defineFeature("statements", (r) => {
    r.screen({ id: "statement-upload-list", type: "custom", renderer: { react: "stub" } });
  });
  const toList = { screen: "product-list", idFrom: "parentId" };

  test.each<[string, ReturnType<typeof makeFeature>[]]>([
    ["existing screen-id", [makeFeature("product-list", ["product-list"])]],
    ["no redirect set (default: list)", [makeFeature()]],
    [
      "fully qualified cross-feature QN",
      [makeFeature("statements:screen:statement-upload-list"), statements],
    ],
    [
      "object → existing id-carrying screen",
      [makeFeature({ screen: "product-edit", idFrom: "parentId" })],
    ],
    // A custom screen reads the id from the route.
    ["object with idFrom → custom screen", [makeFeature(toList, ["product-list"])]],
  ])("%s → no throw", (_name, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test.each<[string, ReturnType<typeof makeFeature>, RegExp]>([
    [
      "onlyWith on an entityEdit",
      makeFeature({ screen: "product-list", idFrom: "id", onlyWith: "id" }, ["product-list"]),
      /onlyWith is only read for actionForm redirects/,
    ],
    [
      "unknown screen-id",
      makeFeature("ghost-screen"),
      /redirect "ghost-screen" does not resolve to a registered screen/,
    ],
    [
      "unknown cross-feature QN",
      makeFeature("statements:screen:ghost-screen"),
      /redirect "statements:screen:ghost-screen" does not resolve to a registered screen/,
    ],
    [
      "object with idFrom → screen without an id (entityList)",
      makeFeature(toList, [], ["product-list"]),
      /redirect\.idFrom is set but target screen "product-list" \(entityList\) carries no id/,
    ],
    [
      "object → unknown screen-id",
      makeFeature({ screen: "ghost-screen", idFrom: "parentId" }),
      /redirect "ghost-screen" does not resolve to a registered screen/,
    ],
    [
      "object with an empty idFrom",
      makeFeature({ screen: "product-list", idFrom: "  " }, ["product-list"]),
      /redirect\.idFrom is empty/,
    ],
  ])("%s → throws", (_name, feature, error) => {
    expect(() => validateBoot([feature])).toThrow(error);
  });
});

// jsonb/embedded render read-only on entityEdit, so a static `required: true` is unfillable.
// A dynamic FieldCondition cannot be evaluated at boot; that gap is accepted.
describe("no-widget field types + required", () => {
  const lines = createEmbeddedField(
    { note: { type: "text", allowPlaintext: "test_fixture" } },
    { required: true },
  );
  const kind = createTextField({ personal: false, reason: "test_fixture" });
  const editFeatures = (
    entity: string,
    fields: Parameters<typeof createEntity>[0]["fields"],
    screenFields: EntityEditScreenDefinition["layout"]["sections"][number],
  ) => [
    defineFeature("shop", (r) => {
      r.entity(createEntity({ name: entity, fields }));
      r.screen({
        id: `${entity}-edit`,
        type: "entityEdit",
        entity,
        layout: { sections: [screenFields] },
      });
    }),
  ];

  test("embedded field, entity-level required: true → Throw", () => {
    const features = editFeatures("order", { lines }, { fields: ["lines"] });
    expect(() => validateBoot(features)).toThrow(
      /field "lines" is type "embedded", which renders read-only/,
    );
  });

  test("jsonb field, screen-spec required: true override → Throw", () => {
    const features = editFeatures(
      "order",
      { data: createJsonbField() },
      { fields: [{ field: "data", required: true }] },
    );
    expect(() => validateBoot(features)).toThrow(
      /field "data" is type "jsonb", which renders read-only/,
    );
  });

  test.each<[string, ReturnType<typeof editFeatures>]>([
    [
      "embedded with screen-spec required: false override",
      editFeatures("order", { lines }, { fields: [{ field: "lines", required: false }] }),
    ],
    [
      "embedded with screen-spec readOnly: true",
      editFeatures("order", { lines }, { fields: [{ field: "lines", readOnly: true }] }),
    ],
    [
      "embedded with a dynamic screen-spec required condition",
      editFeatures(
        "order",
        { kind, lines },
        { fields: ["kind", { field: "lines", required: { field: "kind", eq: "b2b" } }] },
      ),
    ],
    [
      "multiSelect (has a combobox widget)",
      editFeatures(
        "product",
        { tags: createMultiSelectField({ options: ["a", "b"] as const, required: true }) },
        { fields: ["tags"] },
      ),
    ],
    [
      "embedded LIST (has an EmbeddedListField grid widget)",
      editFeatures(
        "invoice",
        {
          lines: createEmbeddedListField(
            { note: { type: "text", allowPlaintext: "test_fixture" } },
            { required: true },
          ),
        },
        { fields: ["lines"] },
      ),
    ],
  ])("required %s → no throw", (_name, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("files and images field, screen-spec required: true → no throw (FileListField)", async () => {
    const features = editFeatures(
      "order",
      { attachments: createFilesField(), gallery: createImagesField() },
      {
        fields: [
          { field: "attachments", required: true },
          { field: "gallery", required: true },
        ],
      },
    );
    await withEnv({ FILE_STORAGE_PROVIDER: "local" }, () => {
      expect(() => validateBoot(features)).not.toThrow();
    });
  });
});
