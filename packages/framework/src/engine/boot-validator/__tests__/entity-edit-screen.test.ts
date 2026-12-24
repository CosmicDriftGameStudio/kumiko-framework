import { describe, expect, test } from "bun:test";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import type { EntityEditScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import {
  booting,
  editScreen,
  listScreen,
  textEntity,
  validateBoot,
} from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createFilesField,
  createImagesField,
  createJsonbField,
  createMultiSelectField,
} from "../../factories.ts";
import { customScreen, customScreenFeature, type Loose, screenFrom } from "./_screen-fixtures.ts";

const statements = customScreenFeature("statements", "statement-upload-list");

/** Boots an edit screen for product next to its list and the custom screen "overview". */
const productEdit = (rest: Partial<EntityEditScreenDefinition>) => () =>
  validateBoot([
    defineFeature("shop", (r) => {
      r.entity(textEntity("product", ["name", "sku"]));
      r.screen(customScreen("overview"));
      r.screen(listScreen("product-list", "product", ["name"]));
      r.screen(editScreen("product-edit", "product", ["name", "sku"], rest));
    }),
    statements,
  ]);
type Layout = EntityEditScreenDefinition["layout"];
const layout = (sections: Loose[], mode?: "wizard") =>
  productEdit({ layout: { sections, ...(mode && { mode }) } as unknown as Layout });
const redirect = (target: EntityEditScreenDefinition["redirect"]) =>
  productEdit({ redirect: target });
// A missing react/native marker would render the extension slot empty at runtime.
const extension = (component: Loose) =>
  layout([{ kind: "extension", title: "Custom Fields", component }]);
const step1 = { title: "Step 1", fields: ["name"] };

describe("entityEdit screen", () => {
  test.each<[string, () => void]>([
    ["a layout without mode and redirect", productEdit({})],
    ["an extension section with a react component", extension({ react: "CustomFieldsPanel" })],
    ["an extension section with a native component", extension({ native: "CustomFieldsPanel" })],
    ["a wizard with two titled sections", layout([step1, { ...step1, title: "Step 2" }], "wizard")],
    ["a redirect to a screen of the feature", redirect("overview")],
    ["a redirect to another feature", redirect("statements:screen:statement-upload-list")],
    ["idFrom for a record screen", redirect({ screen: "product-edit", idFrom: "parentId" })],
    // A custom screen reads the id from the route.
    ["idFrom for a custom screen", redirect({ screen: "overview", idFrom: "parentId" })],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [
      /extension section "Custom Fields" has no component — declare a react\/native component marker/,
      extension({}),
    ],
    [/mode: "wizard" but only 1 section\(s\)/, layout([step1], "wizard")],
    [/sections\[1\] has no title/, layout([step1, { fields: ["sku"] }], "wizard")],
    [
      /onlyWith is only read for actionForm redirects/,
      redirect({ screen: "overview", idFrom: "id", onlyWith: "id" }),
    ],
    [/redirect "ghost-screen" does not resolve to a registered screen/, redirect("ghost-screen")],
    [
      /redirect "ghost-screen" does not resolve to a registered screen/,
      redirect({ screen: "ghost-screen", idFrom: "parentId" }),
    ],
    [
      /redirect "statements:screen:ghost-screen" does not resolve to a registered screen/,
      redirect("statements:screen:ghost-screen"),
    ],
    [
      /redirect\.idFrom is set but target screen "product-list" \(entityList\) carries no id/,
      redirect({ screen: "product-list", idFrom: "parentId" }),
    ],
    [/redirect\.idFrom is empty/, redirect({ screen: "overview", idFrom: "  " })],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

// jsonb/embedded render read-only on entityEdit, so a static `required: true` is unfillable.
// A dynamic FieldCondition cannot be evaluated at boot; that gap is accepted.
describe("entityEdit — required fields without an input widget", () => {
  const note = { note: { type: "text", allowPlaintext: "test_fixture" } } as const;
  const businessFiles = { personal: false, reason: "is_business_data" } as const;
  const orderEntity = createEntity({
    name: "order",
    fields: {
      kind: plaintextText,
      lines: createEmbeddedField(note, { required: true }),
      grid: createEmbeddedListField(note, { required: true }),
      data: createJsonbField(),
      tags: createMultiSelectField({ options: ["a", "b"] as const, required: true }),
      attachments: createFilesField(businessFiles),
      gallery: createImagesField(businessFiles),
    },
  });
  const showing = (...fields: (string | Loose)[]) =>
    booting("shop", (r) => {
      r.entity(orderEntity);
      const sections = [{ fields }];
      const edit = { id: "order-edit", type: "entityEdit", entity: "order", layout: { sections } };
      r.screen(screenFrom(edit));
    });
  // The entity has file fields, which demand a storage provider at boot.
  const withStorage = (assertion: () => void) =>
    withEnv({ FILE_STORAGE_PROVIDER: "local" }, assertion);

  test.each<[RegExp, string | Loose]>([
    [/field "lines" is type "embedded", which renders read-only/, "lines"],
    [/field "data" is type "jsonb", which renders read-only/, { field: "data", required: true }],
  ])("rejects %p", async (message, field) => {
    await withStorage(() => expect(showing(field)).toThrow(message));
  });

  test.each<[string, (string | Loose)[]]>([
    ["embedded with required: false", [{ field: "lines", required: false }]],
    ["embedded with readOnly: true", [{ field: "lines", readOnly: true }]],
    [
      "embedded with a dynamic required condition",
      ["kind", { field: "lines", required: { field: "kind", eq: "b2b" } }],
    ],
    ["a multiSelect, which has a combobox", ["tags"]],
    ["an embedded list, which has a grid", ["grid"]],
    ["a files field", [{ field: "attachments", required: true }]],
    ["an images field", [{ field: "gallery", required: true }]],
  ])("accepts %s", async (_name, fields) => {
    await withStorage(() => expect(showing(...fields)).not.toThrow());
  });
});

describe("screen ids and types", () => {
  const settings = (feature: string, id: string) => customScreenFeature(feature, id);

  test("a short id must be unique across features", () => {
    expect(() =>
      validateBoot([settings("shop", "settings"), settings("billing", "settings")]),
    ).toThrow(/Screen short-id "settings" is registered by 2 features \(shop, billing\)/);
    expect(() =>
      validateBoot([settings("shop", "shop-settings"), settings("billing", "billing-settings")]),
    ).not.toThrow();
  });

  // The renderer uses the id as URL parameter namespace (`<id>.sort=…`), so "." must not occur.
  test('defineFeature rejects an id with "."', () => {
    expect(() => settings("shop", "product.list")).toThrow(/kebab-case/);
  });

  test("an unknown type is reported as such, not as a missing nav entry", () => {
    const mystery = (withNav: boolean) =>
      booting("shop", (r) => {
        r.screen(customScreen("home"));
        if (withNav) r.nav({ id: "home", label: "Home", screen: "shop:screen:home" });
        r.screen(screenFrom({ id: "mystery", type: "bogus" }));
      });
    expect(mystery(false)).toThrow(/Screen "mystery" has unknown type "bogus"\./);
    expect(mystery(true)).toThrow(/Screen "mystery" has unknown type "bogus"\./);
    expect(mystery(true)).not.toThrow(/Screen "mystery" has no nav entry/);
  });
});
