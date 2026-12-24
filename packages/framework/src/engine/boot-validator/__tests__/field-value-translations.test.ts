import { expect, test } from "bun:test";
import { listScreen, translate } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  createEmbeddedListField,
  createEntity,
  createMultiSelectField,
  createSelectField,
} from "../../factories.ts";
import { validateFieldValueTranslations } from "../i18n-keys.ts";

const ALL_KEYS = [
  "status:option:open",
  "status:option:done",
  "tags:option:a",
  "tags:option:b",
  "lines:cell:label",
  "lines:cell:kind",
  "lines:cell:kind:option:goods",
  "lines:cell:kind:option:service",
].map((key) => `shop:entity:order:field:${key}`);

/** The shop with every key translated, except those ending in one of `missing`. */
const validating = (missing: readonly string[], enabled: boolean | undefined) => () => {
  const shop = defineFeature("shop", (r) => {
    const status = createSelectField({ options: ["open", "done"] });
    const tags = createMultiSelectField({ options: ["a", "b"] });
    const lines = createEmbeddedListField({
      label: { type: "text", allowPlaintext: "test_fixture" },
      kind: { type: "select", options: ["goods", "service"] },
    });
    r.entity(
      createEntity({ name: "order", fields: { title: plaintextText, status, tags, lines } }),
    );
    r.screen(listScreen("order-list", "order", ["title", "status"]));
    r.screen({
      id: "order-edit",
      type: "entityEdit",
      entity: "order",
      layout: {
        sections: [{ fields: ["status", "lines"] }, { groups: [{ title: "x", fields: ["tags"] }] }],
      },
    });
    translate(r, ...ALL_KEYS.filter((key) => !missing.some((ending) => key.endsWith(ending))));
  });
  validateFieldValueTranslations([shop], enabled);
};

test.each([undefined, false])("checks nothing when the option is %p", (enabled) => {
  expect(validating([""], enabled)).not.toThrow();
});

test("passes when every option, group field and embedded cell key exists", () => {
  expect(validating([], true)).not.toThrow();
});

test.each<[string, string[]]>([
  [
    "options of a plain and a grouped field",
    ["status:option:done", "tags:option:a", "tags:option:b"],
  ],
  ["an option of an embedded cell", ["lines:cell:kind:option:service"]],
])("reports exactly the missing keys in one error: %s", (_name, missing) => {
  let message = "";
  try {
    validating(missing, true)();
  } catch (error) {
    message = String(error);
  }
  const reported = ALL_KEYS.filter((key) => new RegExp(`${key}(?!:)`).test(message));
  expect(reported).toEqual(missing.map((key) => `shop:entity:order:field:${key}`));
});
