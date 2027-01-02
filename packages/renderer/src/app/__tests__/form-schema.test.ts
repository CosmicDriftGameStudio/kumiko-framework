import { describe, expect, test } from "bun:test";
import type {
  EditFieldSpec,
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import * as z from "zod";
import { createFormController } from "../../headless/index.ts";
import {
  allOfSchemas,
  buildFormSchema,
  OPTION_NOT_AVAILABLE_I18N_KEY,
  REQUIRED_FIELD_I18N_KEY,
} from "../form-schema.ts";

type Fields = EntityDefinition["fields"];
type Values = Record<string, unknown>;

function screenWith(fields: readonly EditFieldSpec[]): EntityEditScreenDefinition {
  return { id: "s", type: "entityEdit", entity: "e", layout: { sections: [{ fields }] } };
}

function entityWith(fields: Fields): EntityDefinition {
  return { fields } as EntityDefinition;
}

const text = (required: boolean) =>
  ({ type: "text", allowPlaintext: "test fixture value, not personal data", required }) as const;

const issuePaths = (result: ReturnType<ReturnType<typeof buildFormSchema>["safeParse"]>) =>
  result.success ? [] : result.error.issues.map((issue) => issue.path);

describe("buildFormSchema", () => {
  const requiredName = { name: text(true) };
  const tags: Fields = { tags: { type: "multiSelect", required: true, options: ["a", "b"] } };
  const price: Fields = { price: { type: "money", required: true } };
  const optionalX = { x: text(false) };

  test.each<[string, Fields, EditFieldSpec, Values]>([
    ['required text ""', requiredName, "name", { name: "" }],
    ["required text null", requiredName, "name", { name: null }],
    ["required text undefined", requiredName, "name", { name: undefined }],
    ["required text []", requiredName, "name", { name: [] }],
    ["required multiSelect, empty array", tags, "tags", { tags: [] }],
    ["required money undefined (has a widget)", price, "price", { price: undefined }],
    [
      "spec required:true on an entity-optional field, empty",
      optionalX,
      { field: "x", required: true },
      { x: "" },
    ],
  ])("%s → one issue on that field", (_name, fields, spec, values) => {
    const schema = buildFormSchema(entityWith(fields), screenWith([spec]), "create");
    const field = typeof spec === "string" ? spec : spec.field;
    expect(issuePaths(schema.safeParse(values))).toEqual([[field]]);
  });

  const amount: Fields = { name: { type: "number", required: true } };
  const gallery: Fields = { gallery: { type: "images" } };
  const requiredGallery: EditFieldSpec[] = [{ field: "gallery", required: true }];

  test.each<[string, Fields, EditFieldSpec[], Values]>([
    ["required number 0", amount, ["name"], { name: 0 }],
    ["required number false", amount, ["name"], { name: false }],
    ['required number "Ada"', amount, ["name"], { name: "Ada" }],
    ["optional field left empty", { name: text(false) }, ["name"], { name: "" }],
    [
      "required field not rendered by the layout",
      { name: text(true), hidden: text(true) },
      ["name"],
      { name: "Ada", hidden: "" },
    ],
    ["required multiSelect, non-empty array", tags, ["tags"], { tags: ["a"] }],
    ["jsonb (no editable widget)", { data: { type: "jsonb" } }, ["data"], { data: undefined }],
    [
      "required embedded (no editable widget)",
      { lines: { type: "embedded", required: true, schema: {} } },
      ["lines"],
      { lines: undefined },
    ],
    [
      "required images with one file id",
      gallery,
      requiredGallery,
      { gallery: ["11111111-1111-1111-1111-111111111111"] },
    ],
    ["required money as bare number (create form)", price, ["price"], { price: 1000 }],
    [
      "required money as {amount,currency} (update form)",
      price,
      ["price"],
      { price: { amount: 10, currency: "EUR" } },
    ],
    [
      "spec required:false on an entity-required field, empty",
      { x: text(true) },
      [{ field: "x", required: false }],
      { x: "" },
    ],
    [
      "readOnly entity-required field, empty (unresolvable by the user)",
      { x: text(true) },
      [{ field: "x", readOnly: true }],
      { x: "" },
    ],
  ])("%s → no issue", (_name, fields, specs, values) => {
    const schema = buildFormSchema(entityWith(fields), screenWith(specs), "create");
    expect(schema.safeParse(values).success).toBe(true);
  });

  test("required embedded list field → issue when missing (has EmbeddedListField widget)", () => {
    const entity = entityWith({
      lines: { type: "embedded", multiple: true, required: true, schema: {} },
    });
    const schema = buildFormSchema(entity, screenWith(["lines"]), "create");
    expect(schema.safeParse({ lines: undefined }).success).toBe(false);
  });

  test.each([
    ["files", "attachments"],
    ["images", "gallery"],
  ] as const)("required %s field → issue when missing or an empty array", (type, name) => {
    const screen = screenWith([{ field: name, required: true }]);
    const schema = buildFormSchema(entityWith({ [name]: { type } }), screen, "create");
    expect(schema.safeParse({ [name]: undefined }).success).toBe(false);
    expect(schema.safeParse({ [name]: [] }).success).toBe(false);
  });

  test("required field inside a groups-only section → presence issue", () => {
    const screen: EntityEditScreenDefinition = {
      ...screenWith([]),
      layout: { sections: [{ groups: [{ title: "g", fields: ["name"] }] }] },
    };
    const result = buildFormSchema(entityWith(requiredName), screen, "create").safeParse({
      name: "",
    });
    expect(result.success).toBe(false);
    expect(issuePaths(result)[0]).toEqual(["name"]);
  });

  test("required field missing → issue carries the required-field i18nKey override", () => {
    const schema = buildFormSchema(entityWith(requiredName), screenWith(["name"]), "create");
    const result = schema.safeParse({ name: "" });
    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues[0];
    if (issue?.code !== "custom") throw new Error("expected a custom issue");
    expect(issue.params).toMatchObject({ i18nKey: REQUIRED_FIELD_I18N_KEY });
  });

  // The seam the bug lived in: only createFormController's validate() feeds FormSnapshot.errors
  // to RenderField, so buildFormSchema() alone can't catch a break in that hand-off.
  test("end-to-end via createFormController: required field left empty → snapshot error carries kumiko.validation.required", () => {
    const form = createFormController({
      initial: { name: "" },
      schema: buildFormSchema(entityWith(requiredName), screenWith(["name"]), "create"),
    });

    expect(form.validate()).toBe(false);
    expect(form.getSnapshot().errors["name"]?.[0]?.i18nKey).toBe(REQUIRED_FIELD_I18N_KEY);
  });

  test("conditional required, entity-optional field (screen spec)", () => {
    const entity = entityWith({ kind: text(false), x: text(false) });
    const screen = screenWith([
      "kind",
      { field: "x", required: { field: "kind", eq: "business" } },
    ]);
    const schema = buildFormSchema(entity, screen, "create");

    expect(schema.safeParse({ kind: "private", x: "" }).success).toBe(true);
    expect(issuePaths(schema.safeParse({ kind: "business", x: "" }))).toEqual([["x"]]);
  });

  describe("unchangedFrom (update, payloadMode changes)", () => {
    const entity = entityWith({ legacy: text(true), other: text(false) });
    const screen = screenWith(["legacy", "other"]);
    const loaded = { legacy: "", other: "a" };

    test("legacy row: required field empty and untouched does not block saving another field", () => {
      const schema = buildFormSchema(entity, screen, "update", loaded);
      expect(schema.safeParse({ legacy: "", other: "b" }).success).toBe(true);
    });

    test("required field that held a value and was cleared is still flagged", () => {
      const schema = buildFormSchema(entity, screen, "update", { legacy: "x", other: "a" });
      const result = schema.safeParse({ legacy: "", other: "a" });
      expect(result.success).toBe(false);
      expect(issuePaths(result)[0]).toEqual(["legacy"]);
    });

    test("without unchangedFrom (create) the empty required field is flagged", () => {
      expect(buildFormSchema(entity, screen, "create").safeParse(loaded).success).toBe(false);
    });
  });

  describe("required field with an entity default", () => {
    const basis = { type: "select", options: ["accrual", "cash"], required: true } as const;
    const select: Fields = { basis: { ...basis, default: "accrual" } };
    const textField: Fields = { basis: { ...text(true), default: "accrual" } };
    const noDefault: Fields = { basis };

    test.each<[string, Fields, "create" | "update", boolean]>([
      ["create: empty select passes, the server applies the default", select, "create", true],
      ["update: an empty select is still flagged", select, "update", false],
      ["create: cleared text stays flagged, the server rejects ''", textField, "create", false],
      ["create: a required select without default stays flagged", noDefault, "create", false],
    ])("%s", (_name, fields, mode, success) => {
      const schema = buildFormSchema(entityWith(fields), screenWith(["basis"]), mode);
      expect(schema.safeParse({ basis: "" }).success).toBe(success);
    });
  });

  describe("select conditionalOptions", () => {
    const entity = entityWith({
      kind: { type: "select", options: ["http", "heartbeat"] },
      interval: {
        type: "select",
        options: ["60", "3600"],
        conditionalOptions: [{ options: ["3600"], when: { field: "kind", eq: "heartbeat" } }],
      },
    });
    const screen = screenWith(["kind", "interval"]);
    const loaded = { kind: "heartbeat", interval: "3600" };
    const switched = { kind: "http", interval: "3600" };

    test("changing the condition field flags the stored option although the option itself is unchanged", () => {
      const result = buildFormSchema(entity, screen, "update", loaded).safeParse(switched);
      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.issues[0]?.path).toEqual(["interval"]);
      expect(result.error.issues[0]).toMatchObject({
        params: { i18nKey: OPTION_NOT_AVAILABLE_I18N_KEY },
      });
    });

    test("a caller rule for the filled field is reported next to the unavailable option", () => {
      const callerRule = z.object({ interval: z.string().max(2, "too slow") });
      const both = allOfSchemas(callerRule, buildFormSchema(entity, screen, "create"));
      const messages = both.safeParse(switched).error?.issues.map(({ message }) => message);
      expect(messages).toHaveLength(2);
      expect(messages?.[0]).toBe("too slow");
    });

    test("an untouched row stays saveable", () => {
      const schema = buildFormSchema(entity, screen, "update", loaded);
      expect(schema.safeParse(loaded).success).toBe(true);
    });

    test("a read-only select the user cannot change is reported on its condition field", () => {
      const readOnly = screenWith(["kind", { field: "interval", readOnly: true }]);
      const result = buildFormSchema(entity, readOnly, "update", loaded).safeParse(switched);
      expect(result.success).toBe(false);
      expect(issuePaths(result)[0]).toEqual(["kind"]);
    });

    test("an unavailable option is flagged on create", () => {
      expect(buildFormSchema(entity, screen, "create").safeParse(switched).success).toBe(false);
    });
  });

  describe("writeExcludedFields skips the field for that verb only", () => {
    const entity = entityWith({ name: text(true), slug: text(true) });
    const screen: EntityEditScreenDefinition = {
      ...screenWith(["name", "slug"]),
      writeExcludedFields: { create: ["slug"], update: ["name"] },
    };

    test.each<["create" | "update", string, Values, boolean]>([
      ["create", "ignores the create-excluded required field", { name: "a" }, true],
      ["create", "still checks the rest", { slug: "s" }, false],
      ["update", "ignores the update-excluded required field", { slug: "s" }, true],
      ["update", "still checks the rest", { name: "a" }, false],
    ])("%s %s", (mode, _what, values, success) => {
      expect(buildFormSchema(entity, screen, mode).safeParse(values).success).toBe(success);
    });
  });
});

describe("buildFormSchema — conditional requirements", () => {
  const isNotOk = { field: "result", eq: "not_ok" } as const;
  const entity = entityWith({
    checkpoints: {
      type: "embedded",
      multiple: true,
      schema: {
        result: { type: "select", options: ["ok", "not_ok"] },
        finding: { type: "text", visibleWhen: isNotOk, requiredWhen: isNotOk },
      },
    },
    condition: {
      type: "text",
      allowPlaintext: "test fixture value, not personal data",
      visibleWhen: { field: "operation", eq: "with_condition" },
      requiredWhen: { field: "operation", eq: "with_condition" },
    },
    operation: { type: "select", options: ["yes", "with_condition"] },
  } as Fields);
  const schema = buildFormSchema(
    entity,
    screenWith(["checkpoints", "operation", "condition"]),
    "create",
  );

  test("reports the embedded cell path when requiredWhen holds and the value is missing", () => {
    const result = schema.safeParse({
      checkpoints: [{ result: "ok" }, { result: "not_ok" }],
      operation: "yes",
    });
    expect(result.success).toBe(false);
    expect(issuePaths(result)).toEqual([["checkpoints", 1, "finding"]]);
  });

  test("a filled finding passes; a top-level requiredWhen reports the field", () => {
    const filled = [{ result: "not_ok", finding: "worn" }];
    expect(schema.safeParse({ checkpoints: filled, operation: "yes" }).success).toBe(true);
    const result = schema.safeParse({ checkpoints: [], operation: "with_condition" });
    expect(result.success).toBe(false);
    expect(issuePaths(result)).toEqual([["condition"]]);
  });
});

describe("buildFormSchema — notBefore", () => {
  const window: Fields = {
    from: { type: "timestamp" },
    to: { type: "timestamp", notBefore: "from" },
  };
  const schema = buildFormSchema(entityWith(window), screenWith(["from", "to"]), "create");
  const from = "2026-05-01T23:00:00Z";

  test.each<[string, string, string[][]]>([
    ["before the start", "2026-05-01T01:00:00Z", [["to"]]],
    ["at the start", from, []],
    ["after the start", "2026-05-02T01:00:00Z", []],
    ["empty", "", []],
  ])("an end %s", (_name, to, paths) => {
    expect(issuePaths(schema.safeParse({ from, to }))).toEqual(paths);
  });

  test("seconds of the start do not reject the same minute", () => {
    const value = { from: "2026-05-01T23:00:42Z", to: from };
    expect(issuePaths(schema.safeParse(value))).toEqual([]);
  });

  test("a stored wrong pair blocks only once one of the two is edited", () => {
    const stored = { from, to: "2026-05-01T01:00:00Z" };
    const update = buildFormSchema(
      entityWith(window),
      screenWith(["from", "to"]),
      "update",
      stored,
    );
    expect(issuePaths(update.safeParse(stored))).toEqual([]);
    const edited = { ...stored, to: "2026-05-01T02:00:00Z" };
    expect(issuePaths(update.safeParse(edited))).toEqual([["to"]]);
  });
});
