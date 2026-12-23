import { describe, expect, test } from "bun:test";
import {
  createBooleanField,
  createEntity,
  createMoneyField,
  createMultiSelectField,
  createSelectField,
  createTextField,
} from "../factories.ts";
import { buildInsertSchema, buildUpdateSchema } from "../schema-builder.ts";

type Fields = Parameters<typeof createEntity>[0]["fields"];
type TextOptions = { required?: boolean; format?: "email" | "url" | "iban"; maxLength?: number };

const text = (options: TextOptions = {}) =>
  createTextField({ ...options, personal: false, reason: "test_fixture" });
const entityOf = (fields: Fields) => createEntity({ name: "entity", table: "Users", fields });

describe("buildUpdateSchema", () => {
  const user = entityOf({
    email: text({ required: true, format: "email" }),
    firstName: text(),
    isEnabled: createBooleanField(),
  });

  test.each<[string, object, boolean]>([
    ["an empty update is valid", {}, true],
    ["a partial update is valid", { firstName: "Marc" }, true],
    ["types are still validated", { isEnabled: "nope" }, false],
    ["a valid provided email passes", { email: "valid@test.de" }, true],
    ["the format is validated on a provided field", { email: "not-email" }, false],
  ])("all fields are optional: %s", (_name, input, success) => {
    expect(buildUpdateSchema(user).safeParse(input).success).toBe(success);
  });

  const contact = entityOf({ email: text({ format: "email" }), site: text({ format: "url" }) });

  test.each<[string, object, boolean]>([
    ["empty email and url", { email: "", site: "" }, true],
    ["valid email and url", { email: "a@b.de", site: "https://b.de" }, true],
    ["a blank email", { email: "   " }, false],
    ["a malformed email", { email: "not-email" }, false],
    ["a malformed url", { site: "b.de" }, false],
  ])("optional email or url field: %s", (_name, input, success) => {
    expect(buildInsertSchema(contact).safeParse(input).success).toBe(success);
  });

  test("a url field accepts 300 characters and rejects more than 2048", () => {
    const entity = entityOf({ site: text({ format: "url", maxLength: 5000 }) });
    const schema = buildInsertSchema(entity);
    expect(schema.safeParse({ site: `https://b.de/${"a".repeat(287)}` }).success).toBe(true);
    expect(schema.safeParse({ site: `https://b.de/${"a".repeat(2040)}` }).success).toBe(false);
  });

  test("a checked format stores the value without surrounding whitespace", () => {
    const entity = entityOf({ email: text({ format: "email" }), iban: text({ format: "iban" }) });
    const parsed = buildInsertSchema(entity).safeParse({
      email: " a@b.de ",
      iban: " DE89370400440532013000 ",
    });
    expect(parsed.data).toMatchObject({ email: "a@b.de", iban: "DE89370400440532013000" });
  });

  // "" from an untouched <select> is a submission, not an omission: it maps to the default, or to
  // an explicit null (undefined would drop out of the changes payload and silently not clear).
  // An omitted field stays untouched: update never applies a default to it.
  const options = ["de", "en"] as const;
  const plain = createSelectField({ options });
  const withDefault = createSelectField({ options, default: "de" });
  const required = createSelectField({ options, default: "de", required: true });

  test.each<
    [string, typeof plain | typeof withDefault | typeof required, object, Record<string, unknown>]
  >([
    ["optional: empty string clears to null", plain, { locale: "" }, { locale: null }],
    ["optional: omitted stays untouched", plain, {}, {}],
    ["with default: empty string gives the default", withDefault, { locale: "" }, { locale: "de" }],
    ["with default: omitted stays untouched", withDefault, {}, {}],
    ["required: empty string gives the default", required, { locale: "" }, { locale: "de" }],
  ])("select on update, %s", (_name, locale, input, data) => {
    expect(buildUpdateSchema(entityOf({ locale })).safeParse(input).data).toStrictEqual(data);
  });

  describe("null clears an optional stored field", () => {
    const schema = buildUpdateSchema(
      entityOf({
        endpoint: text(),
        title: text({ required: true }),
        locale: withDefault,
        tags: createMultiSelectField({ options: ["a", "b"] }),
      }),
    );

    test.each<[string, object, object]>([
      ["optional text accepts null and keeps it", { endpoint: null }, { endpoint: null }],
      ["select with default maps null to the default", { locale: null }, { locale: "de" }],
    ])("%s", (_name, input, data) => {
      expect(schema.safeParse(input).data).toMatchObject(data);
    });

    test.each<[string, object]>([
      ["a required field", { title: null }],
      ["a NOT NULL jsonb-backed field", { tags: null }],
    ])("%s still rejects null", (_name, input) => {
      expect(schema.safeParse(input).success).toBe(false);
    });

    test("optional money rejects null (the currency column would keep its stale value)", () => {
      const money = entityOf({ price: createMoneyField() });
      expect(buildUpdateSchema(money).safeParse({ price: null }).success).toBe(false);
    });
  });
});
