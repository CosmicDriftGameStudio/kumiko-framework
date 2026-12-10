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

describe("buildUpdateSchema", () => {
  test("all fields are optional", () => {
    const entity = createEntity({
      name: "entity",
      table: "Users",
      fields: {
        email: createTextField({
          required: true,
          format: "email",
          personal: false,
          reason: "test_fixture",
        }),
        firstName: createTextField({ personal: false, reason: "test_fixture" }),
        isEnabled: createBooleanField(),
      },
    });

    const schema = buildUpdateSchema(entity);

    // Empty update is valid
    expect(schema.safeParse({}).success).toBe(true);

    // Partial update is valid
    expect(schema.safeParse({ firstName: "Marc" }).success).toBe(true);

    // Still validates types
    expect(schema.safeParse({ isEnabled: "nope" }).success).toBe(false);
  });

  test("still validates format on provided fields", () => {
    const entity = createEntity({
      name: "entity",
      table: "Users",
      fields: {
        email: createTextField({
          required: true,
          format: "email",
          personal: false,
          reason: "test_fixture",
        }),
      },
    });

    const schema = buildUpdateSchema(entity);

    expect(schema.safeParse({ email: "valid@test.de" }).success).toBe(true);
    expect(schema.safeParse({ email: "not-email" }).success).toBe(false);
  });

  test("an optional email or url field accepts empty, rejects blank and malformed values", () => {
    const entity = createEntity({
      name: "entity",
      table: "Users",
      fields: {
        email: createTextField({ format: "email", personal: false, reason: "test_fixture" }),
        site: createTextField({ format: "url", personal: false, reason: "test_fixture" }),
      },
    });
    const schema = buildInsertSchema(entity);

    expect(schema.safeParse({ email: "", site: "" }).success).toBe(true);
    expect(schema.safeParse({ email: "a@b.de", site: "https://b.de" }).success).toBe(true);
    expect(schema.safeParse({ email: "   " }).success).toBe(false);
    expect(schema.safeParse({ email: "not-email" }).success).toBe(false);
    expect(schema.safeParse({ site: "b.de" }).success).toBe(false);
  });

  test("a url field accepts 300 characters and rejects more than 2048", () => {
    const entity = createEntity({
      name: "entity",
      table: "Users",
      fields: {
        site: createTextField({
          format: "url",
          maxLength: 5000,
          personal: false,
          reason: "test_fixture",
        }),
      },
    });
    const schema = buildInsertSchema(entity);
    expect(schema.safeParse({ site: `https://b.de/${"a".repeat(287)}` }).success).toBe(true);
    expect(schema.safeParse({ site: `https://b.de/${"a".repeat(2040)}` }).success).toBe(false);
  });

  test("a checked format stores the value without surrounding whitespace", () => {
    const entity = createEntity({
      name: "entity",
      table: "Users",
      fields: {
        email: createTextField({ format: "email", personal: false, reason: "test_fixture" }),
        iban: createTextField({ format: "iban", personal: false, reason: "test_fixture" }),
      },
    });
    const parsed = buildInsertSchema(entity).safeParse({
      email: " a@b.de ",
      iban: " DE89370400440532013000 ",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data["email"]).toBe("a@b.de");
      expect(parsed.data["iban"]).toBe("DE89370400440532013000");
    }
  });

  // Clearing a previously-set optional select back to "unset" must
  // work through the update path too — "" from an untouched <select> maps to
  // an explicit `null`, not `undefined` (which would be dropped from the
  // changes payload and silently no-op instead of clearing).
  test("optional select accepts empty string as an explicit clear-to-null", () => {
    const entity = createEntity({
      name: "entity",
      table: "Test",
      fields: { locale: createSelectField({ options: ["de", "en"] as const }) },
    });

    const schema = buildUpdateSchema(entity);
    const result = schema.safeParse({ locale: "" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data["locale"]).toBeNull();
    }
  });

  test("omitting an optional select on update leaves it untouched", () => {
    const entity = createEntity({
      name: "entity",
      table: "Test",
      fields: { locale: createSelectField({ options: ["de", "en"] as const }) },
    });

    const schema = buildUpdateSchema(entity);
    const result = schema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(Object.hasOwn(result.data, "locale")).toBe(false);
    }
  });

  // buildUpdateSchema never applies defaults for an OMITTED field —
  // omitting a field must leave it untouched. But an explicit `""` from an
  // untouched <select> is a submission, not an omission, and "a field with a
  // default is never unset" — so "" must map to the field's default on update
  // too, not clobber an existing value to null.
  test("optional select with default on update: empty string falls back to the default", () => {
    const entity = createEntity({
      name: "entity",
      table: "Test",
      fields: {
        locale: createSelectField({ options: ["de", "en"] as const, default: "de" }),
      },
    });

    const schema = buildUpdateSchema(entity);
    const result = schema.safeParse({ locale: "" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data["locale"]).toBe("de");
    }
  });

  test("optional select with default on update: omitting the field leaves it untouched", () => {
    const entity = createEntity({
      name: "entity",
      table: "Test",
      fields: {
        locale: createSelectField({ options: ["de", "en"] as const, default: "de" }),
      },
    });

    const schema = buildUpdateSchema(entity);
    const result = schema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(Object.hasOwn(result.data, "locale")).toBe(false);
    }
  });

  test("required select with default on update: empty string falls back to the default instead of a required-error", () => {
    const entity = createEntity({
      name: "entity",
      table: "Test",
      fields: {
        locale: createSelectField({
          options: ["de", "en"] as const,
          default: "de",
          required: true,
        }),
      },
    });

    const schema = buildUpdateSchema(entity);
    const result = schema.safeParse({ locale: "" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data["locale"]).toBe("de");
    }
  });

  describe("null clears an optional stored field", () => {
    const entity = createEntity({
      name: "entity",
      table: "NullClear",
      fields: {
        endpoint: createTextField({ personal: false, reason: "test_fixture" }),
        title: createTextField({ required: true, personal: false, reason: "test_fixture" }),
        locale: createSelectField({ options: ["de", "en"], default: "de" }),
        tags: createMultiSelectField({ options: ["a", "b"] }),
      },
    });
    const schema = buildUpdateSchema(entity);

    test("optional text accepts null and keeps it", () => {
      const result = schema.safeParse({ endpoint: null });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data["endpoint"]).toBeNull();
    });

    test("required field still rejects null", () => {
      expect(schema.safeParse({ title: null }).success).toBe(false);
    });

    test("select with default maps null to the default", () => {
      const result = schema.safeParse({ locale: null });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data["locale"]).toBe("de");
    });

    test("NOT NULL jsonb-backed field still rejects null", () => {
      expect(schema.safeParse({ tags: null }).success).toBe(false);
    });

    test("optional money rejects null (the currency column would keep its stale value)", () => {
      const moneyEntity = createEntity({
        name: "money",
        table: "NullClearMoney",
        fields: { price: createMoneyField() },
      });
      expect(buildUpdateSchema(moneyEntity).safeParse({ price: null }).success).toBe(false);
    });
  });
});
