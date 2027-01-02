import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  RowAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { computeEditViewModel } from "../edit.ts";
import type { EditSectionViewModel } from "../types.ts";

type Input = Parameters<typeof computeEditViewModel>[0];
type Sections = EntityEditScreenDefinition["layout"]["sections"];
type SectionSpec = Sections[number];
type FieldSpecs = Extract<SectionSpec, { fields: unknown }>["fields"];
type Options = Partial<Omit<Input, "screen">> & {
  readonly screen?: Partial<EntityEditScreenDefinition>;
};

function isKind<K extends EditSectionViewModel["kind"]>(
  section: EditSectionViewModel | undefined,
  kind: K,
): section is Extract<EditSectionViewModel, { kind: K }> {
  return section?.kind === kind;
}

function sectionOfKind<K extends EditSectionViewModel["kind"]>(
  section: EditSectionViewModel | undefined,
  kind: K,
): Extract<EditSectionViewModel, { kind: K }> {
  if (!isKind(section, kind)) {
    throw new Error(`expected ${kind}-section, got ${section?.kind ?? "undefined"}`);
  }
  return section;
}

const asFields = (section: EditSectionViewModel | undefined) => sectionOfKind(section, "fields");

const entityOf = (fields: Record<string, unknown>) => ({ fields }) as unknown as EntityDefinition;

const orderEntity = entityOf({
  customerName: { type: "text", required: true },
  notes: { type: "text" },
  vatExempt: { type: "boolean" },
  vatReason: { type: "text" },
  kind: { type: "text" },
});

function compute(sections: Sections, { screen, ...input }: Options = {}) {
  return computeEditViewModel({
    screen: {
      id: "orders:screen:order-edit",
      type: "entityEdit",
      entity: "order",
      layout: { sections },
      ...screen,
    },
    entity: orderEntity,
    values: {},
    translate: (key) => key,
    featureName: "orders",
    ...input,
  });
}

const fieldsOf = (fields: FieldSpecs, options?: Options) =>
  asFields(compute([{ title: "x", fields }], options).sections[0]).fields;

const firstField = (fields: FieldSpecs, options?: Options) => fieldsOf(fields, options)[0];

const byFieldName = <T extends { readonly field: string }>(items: readonly T[] | undefined) =>
  Object.fromEntries((items ?? []).map((item) => [item.field, item]));

const prefixed = (key: string) => `t:${key}`;

describe("computeEditViewModel", () => {
  test("flat screen: single section, string-form fields → resolved field view models", () => {
    const vm = compute([{ title: "Hauptdaten", fields: ["customerName", "notes"] }], {
      values: { customerName: "Acme", notes: "VIP" },
    });

    expect(vm.sections).toHaveLength(1);
    const section = vm.sections[0];
    expect(section?.title).toBe("Hauptdaten");
    expect(asFields(section).columns).toBe(1);
    const shared = { type: "text", visible: true, readOnly: false };
    expect(asFields(section).fields).toEqual([
      {
        ...shared,
        field: "customerName",
        label: "orders:entity:order:field:customerName",
        value: "Acme",
        required: true,
      },
      {
        ...shared,
        field: "notes",
        label: "orders:entity:order:field:notes",
        value: "VIP",
        required: false,
      },
    ]);
  });

  test("fieldLabels override the convention key per field; absent fields fall back", () => {
    const fields = fieldsOf(["customerName", "notes"], {
      screen: { fieldLabels: { customerName: "config:mask:customer-name" } },
    });
    expect(fields[0]?.label).toBe("config:mask:customer-name");
    expect(fields[1]?.label).toBe("orders:entity:order:field:notes");
  });

  test("section.columns override is respected; defaults to 1 when absent", () => {
    const vm = compute([
      { title: "Main", columns: 2, fields: ["customerName"] },
      { title: "Notes", fields: ["notes"] },
    ]);
    expect(asFields(vm.sections[0]).columns).toBe(2);
    expect(asFields(vm.sections[1]).columns).toBe(1);
  });

  // A tab is its own panel, where a stacked form's single column wastes the width.
  test("a tabs layout defaults sections to 2 columns, not 1, and carries the declared ids", () => {
    const sections: Sections = [
      { id: "main", title: "Main", fields: ["customerName"] },
      { id: "notes", title: "Notes", columns: 1, fields: ["notes"] },
    ];
    const vm = compute([], { screen: { layout: { mode: "tabs", sections } } });
    expect(vm.sections.map(asFields).map(({ id, columns }) => [id, columns])).toEqual([
      ["main", 2],
      ["notes", 1],
    ]);
  });

  test("visible predicate evaluated against current values (live-reactive)", () => {
    const vatReason = (vatExempt: boolean) =>
      fieldsOf(
        [
          "vatExempt",
          {
            field: "vatReason",
            visible: { field: "vatExempt", eq: true },
            required: { field: "vatExempt", eq: true },
          },
        ],
        { values: { vatExempt } },
      )[1];

    expect(vatReason(false)).toMatchObject({ visible: false, required: false });
    expect(vatReason(true)).toMatchObject({ visible: true, required: true });
  });

  test("section with every field hidden stays visible while one of its actions is visible", () => {
    const danger: SectionSpec = {
      title: "Danger",
      fields: [{ field: "notes", visible: { field: "kind", eq: "company" } }],
      actions: [
        {
          id: "remove",
          label: "Remove",
          handler: "orders:write:remove",
          visible: { field: "kind", ne: "company" },
        },
      ],
    };
    const visibleOf = (kind: string): boolean =>
      asFields(compute([danger], { values: { kind } }).sections[0]).visible;

    expect(visibleOf("person")).toBe(true);
    expect(visibleOf("company")).toBe(true);
  });

  test("a section with all fields hidden is invisible but stays in the array (key stability)", () => {
    const vm = compute(
      [
        {
          title: "Person",
          fields: [{ field: "customerName", visible: { field: "kind", eq: "person" } }],
        },
        {
          title: "Firma",
          fields: [{ field: "notes", visible: { field: "kind", eq: "company" } }],
        },
      ],
      { values: { kind: "person", customerName: "Acme" } },
    );

    expect(vm.sections).toHaveLength(2);
    expect(asFields(vm.sections[0]).visible).toBe(true);
    expect(asFields(vm.sections[1]).visible).toBe(false);
    expect(vm.sections[1]?.title).toBe("Firma");
  });

  test("readonly condition { field, ne } evaluates against form values", () => {
    const readOnlyWhen = (isEditable: boolean) =>
      firstField([{ field: "customerName", readOnly: { field: "isEditable", ne: true } }], {
        values: { customerName: "A", isEditable },
      })?.readOnly;

    expect(readOnlyWhen(false)).toBe(true);
    expect(readOnlyWhen(true)).toBe(false);
  });

  test("screen-level required override wins over entity-level required", () => {
    // customerName is required:true on the entity; a short-form wizard may collect less up-front.
    expect(firstField([{ field: "customerName", required: false }])?.required).toBe(false);
  });

  test("id is extracted from values or null on create (no existing row)", () => {
    const idFor = (values: Record<string, unknown>) =>
      compute([{ title: "x", fields: ["customerName"] }], { values }).id;

    expect(idFor({ customerName: "new" })).toBeNull();
    expect(idFor({ id: "o-1", customerName: "existing" })).toBe("o-1");
  });

  test("unknown field in a section throws — no silent-ignore of a typo", () => {
    expect(() => fieldsOf(["ghost"])).toThrow(/unknown field "ghost"/);
  });

  test("slots pass through for the renderer to mount", () => {
    const slots = { header: { react: "H" } };
    const vm = compute([{ title: "x", fields: ["customerName"] }], { screen: { slots } });
    expect(vm.slots).toBe(slots);
  });

  test("span on field-spec propagates to the view model", () => {
    const vm = compute([{ title: "x", columns: 3, fields: [{ field: "customerName", span: 2 }] }]);
    expect(asFields(vm.sections[0]).fields[0]?.span).toBe(2);
  });

  test("section.description is translated and passed through; absent stays undefined", () => {
    const description = "orders:screen:order-edit.basics.help";
    const vm = compute([
      { title: "Basics", description, fields: ["notes"] },
      { title: "Extra", fields: ["kind"] },
    ]);
    expect(asFields(vm.sections[0]).description).toBe(description);
    expect(asFields(vm.sections[1]).description).toBeUndefined();
  });

  test("field.icon propagates to the view model; absent stays undefined", () => {
    const fields = fieldsOf([{ field: "customerName", icon: "user" }, "notes"]);
    expect(fields[0]?.icon).toBe("user");
    expect(fields[1]?.icon).toBeUndefined();
  });

  test("field.placeholder is translated into the view model; absent stays undefined", () => {
    const fields = fieldsOf([{ field: "customerName", placeholder: "orders.hint.name" }, "notes"], {
      translate: prefixed,
    });
    expect(fields[0]?.placeholder).toBe("t:orders.hint.name");
    expect(fields[1]?.placeholder).toBeUndefined();
  });

  test("prefix, suffix and fillAction reach the view model: texts translated, field ref kept", () => {
    const fillAction = {
      label: "orders.fill.roll",
      query: "orders:query:suggest",
      field: "suggestion",
      params: { pick: ["notes"] },
    };
    const fields = fieldsOf(
      [
        {
          field: "customerName",
          prefix: "orders.affix.https",
          suffix: { field: "notes" },
          fillAction,
        },
        "notes",
      ],
      { translate: prefixed },
    );
    expect(fields[0]?.prefix).toBe("t:orders.affix.https");
    expect(fields[0]?.suffix).toEqual({ field: "notes" });
    expect(fields[0]?.fillAction).toEqual({ ...fillAction, label: "t:orders.fill.roll" });
    expect(fields[1]?.prefix).toBeUndefined();
    expect(fields[1]?.fillAction).toBeUndefined();
  });
});

describe("computeEditViewModel — date/timestamp min/max/locale", () => {
  const born = (fieldDef: Record<string, unknown>) =>
    firstField(["born"], { entity: entityOf({ born: fieldDef }) });

  test("date-Field reicht min/max/locale ins ViewModel", () => {
    const field = born({ type: "date", min: "1900-01-01", max: "2026-06-15", locale: "en-US" });
    expect(field).toMatchObject({ min: "1900-01-01", max: "2026-06-15", dateLocale: "en-US" });
  });

  test("date field without bounds: min/max/dateLocale remain absent", () => {
    const field = born({ type: "date" });
    expect([field?.min, field?.max, field?.dateLocale]).toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("computeEditViewModel — embedded-list cells", () => {
  const lineFieldSchema = {
    description: { type: "text", required: true },
    quantity: { type: "number", required: true },
    unit: { type: "select", options: ["hour", "day"] },
    product: { type: "reference", entity: "product", labelField: "name" },
  };

  const linesDef = (overrides?: Record<string, unknown>) => ({
    type: "embedded",
    multiple: true,
    schema: lineFieldSchema,
    ...overrides,
  });
  const plainMeta = { type: "embedded", schema: { note: { type: "text" } } };

  const linesField = (
    overrides?: Record<string, unknown>,
    spec: FieldSpecs[number] = "lines",
    options?: Options,
  ) =>
    firstField([spec], {
      entity: entityOf({ lines: linesDef(overrides) }),
      values: { lines: [] },
      ...options,
    });

  test("multiple: true embedded field → one cell per schema key with its type metadata", () => {
    const field = linesField();
    expect(field?.type).toBe("embedded");
    expect(field?.embeddedListCells).toHaveLength(4);

    const byField = byFieldName(field?.embeddedListCells);
    expect(byField["description"]).toMatchObject({
      type: "text",
      required: true,
      label: "orders:entity:order:field:lines:cell:description",
    });
    expect(byField["quantity"]).toMatchObject({ type: "number", required: true });
    expect(byField["unit"]).toMatchObject({
      type: "select",
      required: false,
      options: ["hour", "day"],
      optionLabels: { hour: "hour", day: "day" },
    });
    expect(byField["product"]).toMatchObject({
      type: "reference",
      required: false,
      refEntity: "product",
      refFeature: "orders",
      refLabelField: "name",
    });
    expect(byField["product"]?.refOptionsQuery).toBeUndefined();
  });

  test("embeddedList spec: readOnlyCells, fixedRows and select display reach the view-model", () => {
    const unit = { type: "select", options: ["hour", "day"], display: "radio" };
    const field = linesField(
      { schema: { ...lineFieldSchema, unit } },
      { field: "lines", embeddedList: { readOnlyCells: ["description"], fixedRows: true } },
    );
    expect(field?.embeddedListFixedRows).toBe(true);
    const byField = byFieldName(field?.embeddedListCells);
    expect(byField["description"]?.readOnly).toBe(true);
    expect(byField["quantity"]?.readOnly).toBeUndefined();
    expect(byField["unit"]?.display).toBe("radio");
    expect(byField["description"]?.display).toBeUndefined();
  });

  test("without an embeddedList spec no cell is read-only and rows are not fixed", () => {
    const field = linesField();
    expect(field?.embeddedListFixedRows).toBeUndefined();
    expect(field?.embeddedListCells?.some((c) => c.readOnly !== undefined)).toBe(false);
  });

  test("a reference sub-field's optionsQuery reaches the cell view-model", () => {
    const optionsQuery = "orders:query:product:options";
    const product = { ...lineFieldSchema.product, optionsQuery };
    const field = linesField({ schema: { ...lineFieldSchema, product } });
    expect(byFieldName(field?.embeddedListCells)["product"]?.refOptionsQuery).toBe(optionsQuery);
  });

  test("minItems/maxItems/derived/totals pass through onto the field view-model when set", () => {
    const derived = { total: { op: "multiply", from: ["quantity", "unitPrice"] } };
    const totals = ["quantity", "total"];
    const field = linesField({ minItems: 1, maxItems: 20, derived, totals });
    expect(field?.embeddedListMinItems).toBe(1);
    expect(field?.embeddedListMaxItems).toBe(20);
    expect(field?.embeddedListDerived).toEqual({
      total: { op: "multiply", from: ["quantity", "unitPrice"] },
    });
    expect(field?.embeddedListTotals).toEqual(totals);
  });

  test("minItems/maxItems/derived/totals stay undefined when not declared", () => {
    const field = linesField();
    expect(field?.embeddedListMinItems).toBeUndefined();
    expect(field?.embeddedListMaxItems).toBeUndefined();
    expect(field?.embeddedListDerived).toBeUndefined();
    expect(field?.embeddedListTotals).toBeUndefined();
  });

  // The missing cells are how the renderer tells a plain embedded field from an embedded list.
  test("a plain (non-list) embedded field never gets embeddedListCells", () => {
    const field = firstField(["meta"], {
      entity: entityOf({ meta: plainMeta }),
      values: { meta: {} },
    });
    expect(field?.type).toBe("embedded");
    expect(field?.embeddedListCells).toBeUndefined();
    expect(field?.embeddedListMinItems).toBeUndefined();
  });

  test("select-cell options are translated when registered, else fall back to the raw value", () => {
    const field = linesField(undefined, "lines", {
      translate: (key) =>
        key === "orders:entity:order:field:lines:cell:unit:option:hour" ? "Stunde" : key,
    });
    const unit = byFieldName(field?.embeddedListCells)["unit"];
    expect(unit?.optionLabels).toEqual({ hour: "Stunde", day: "day" });
  });

  test.each<[string, Record<string, unknown>, string | undefined, string | undefined]>([
    ["mirrors entity.defaultCurrency", linesDef(), "USD", "USD"],
    ["falls back to EUR without a defaultCurrency", linesDef(), undefined, "EUR"],
    ["is undefined for a plain (non-list) embedded field", plainMeta, "USD", undefined],
  ])("embeddedListCurrency %s", (_name, fieldDef, defaultCurrency, expected) => {
    const entity = { defaultCurrency, fields: { lines: fieldDef } } as unknown as EntityDefinition;
    const field = firstField(["lines"], { entity, values: { lines: [] } });
    expect(field?.embeddedListCurrency).toBe(expected);
  });

  const variants = {
    profile: { fit: "cover", size: { width: 512, height: 512 }, format: "webp" },
    big: { fit: "cover", size: { width: 1024, height: 1024 }, format: "webp" },
  };
  test.each<[string, Record<string, unknown>, "imageVariant" | "capture", string | undefined]>([
    ["is the FIRST declared variant", { variants }, "imageVariant", "profile"],
    ["is undefined without variants", {}, "imageVariant", undefined],
    ["is forwarded when declared", { capture: "environment" }, "capture", "environment"],
    ["is undefined when not declared", {}, "capture", undefined],
  ])("image field, %s: %o %s", (_name, def, property, expected) => {
    const entity = entityOf({ avatar: { type: "image", ...def } });
    expect(firstField(["avatar"], { entity })?.[property]).toBe(expected);
  });

  describe("images field", () => {
    const gallery = () =>
      firstField(["gallery"], {
        entity: entityOf({
          gallery: {
            type: "images",
            accept: ["image/png"],
            maxSize: "5MB",
            capture: "environment",
            variants: { thumb: variants.profile, big: variants.big },
          },
        }),
      });

    test("is treated as a file field: upload target and accept/maxSize travel with it", () => {
      expect(gallery()).toMatchObject({ entityType: "order", fieldName: "gallery" });
      expect(gallery()?.accept).toEqual(["image/png"]);
      expect(gallery()?.maxSize).toBe("5MB");
    });

    test("imageVariant is the first declared variant", () => {
      expect(gallery()?.imageVariant).toBe("thumb");
    });

    test("capture is forwarded when the def carries it", () => {
      expect(gallery()?.capture).toBe("environment");
    });

    test("maxCount travels with files/images fields", () => {
      const entity = entityOf({
        gallery: { type: "images", maxCount: 3 },
        docs: { type: "files", maxCount: 5 },
      });
      const [images, docs] = fieldsOf(["gallery", "docs"], { entity });
      expect(images?.maxCount).toBe(3);
      expect(docs?.maxCount).toBe(5);
    });

    test("inside an actionForm the upload targets the screen, and display travels along", () => {
      const screenQn = "rental:screen:upload-standard-layout";
      const [belege, doc] = fieldsOf(["belege", "doc"], {
        entity: entityOf({
          belege: { type: "files", display: "dropzone" },
          doc: { type: "files" },
        }),
        featureName: "rental",
        actionFormScreenQn: screenQn,
      });
      expect(belege?.uploadActionForm).toBe(screenQn);
      expect(belege?.entityType).toBeUndefined();
      expect(belege?.fieldName).toBe("belege");
      expect(belege?.fileDisplay).toBe("dropzone");
      expect(doc?.fileDisplay).toBeUndefined();
    });

    test("a plain file field gets upload hints but no imageVariant", () => {
      const entity = entityOf({ doc: { type: "file", variants: { thumb: {} } } });
      const field = firstField(["doc"], { entity });
      expect(field?.fieldName).toBe("doc");
      expect(field?.imageVariant).toBeUndefined();
    });
  });
});

describe("computeEditViewModel — multiSelect display/columns/maxRows passthrough", () => {
  const languages = (overrides?: Record<string, unknown>) =>
    firstField(["languages"], {
      entity: entityOf({
        languages: { type: "multiSelect", options: ["en", "de", "es"], ...overrides },
      }),
    });

  test("display/columns/maxRows carry through when set on the field def", () => {
    const set = { display: "checkboxes", columns: 2, maxRows: 3 };
    expect(languages(set)).toMatchObject(set);
  });

  test("display/columns/maxRows are absent when not set on the field def (back-compat)", () => {
    const field = languages();
    expect([field?.display, field?.columns, field?.maxRows]).toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("computeEditViewModel — select conditionalOptions", () => {
  const entity = entityOf({
    kind: { type: "select", options: ["http", "heartbeat"] },
    interval: {
      type: "select",
      options: ["60", "300", "3600"],
      conditionalOptions: [{ options: ["3600"], when: { field: "kind", eq: "heartbeat" } }],
    },
  });
  const monitoring = (values: Record<string, unknown>): Options => ({
    entity,
    values,
    featureName: "monitoring",
  });
  const intervalOptions = (values: Record<string, unknown>) =>
    fieldsOf(["kind", "interval"], monitoring(values)).find((f) => f.field === "interval")?.options;

  test("options are filtered by the live row values", () => {
    expect(intervalOptions({ kind: "http", interval: "60" })).toEqual(["60", "300"]);
    expect(intervalOptions({ kind: "heartbeat", interval: "60" })).toEqual(["60", "300", "3600"]);
  });

  test("renders as dropdown so the widget does not switch with the filtered option count", () => {
    expect(firstField(["interval"], monitoring({ kind: "http" }))?.display).toBe("dropdown");
  });

  test("a stored value that is no longer available stays listed", () => {
    expect(intervalOptions({ kind: "http", interval: "3600" })).toEqual(["60", "300", "3600"]);
  });
});

describe("computeEditViewModel — declared reference metadata", () => {
  // The projectionDetail shim types every field as "text" (see projection-detail-shim.ts), so
  // EditFieldSpec.refEntity must be evaluated before the entity.fields lookup.
  const projectionPseudoEntity = entityOf({ userId: { type: "text" }, ip: { type: "text" } });
  const sessions = (entity: EntityDefinition, values: Record<string, unknown>): Options => ({
    entity,
    values,
    featureName: "sessions",
  });

  test("EditFieldSpec.refEntity marks a reference, even against an all-'text' pseudo-entity", () => {
    const field = firstField(
      [{ field: "userId", refEntity: "user:user", refLabelField: "displayName" }],
      sessions(projectionPseudoEntity, { userId: "u-1" }),
    );
    expect(field).toMatchObject({
      field: "userId",
      type: "reference",
      refEntity: "user",
      refFeature: "user",
      refLabelField: "displayName",
    });
    expect(field?.refMultiple).toBeUndefined();
  });

  test("EditFieldSpec.refEntity does not demote a real multi-reference to a single picker", () => {
    const entity = entityOf({ ownerIds: { type: "reference", entity: "team", multiple: true } });
    const field = firstField(
      [{ field: "ownerIds", refEntity: "user:user" }],
      sessions(entity, { ownerIds: [] }),
    );
    expect(field).toMatchObject({ type: "reference", refEntity: "team", refMultiple: true });
  });

  test("a reference field's optionsQuery reaches the view-model, labelField untouched", () => {
    const entity = entityOf({
      leaseId: {
        type: "reference",
        entity: "lease",
        labelField: "startDate",
        optionsQuery: "deposits:query:lease:options",
      },
    });
    expect(firstField(["leaseId"], { entity, featureName: "deposits" })).toMatchObject({
      type: "reference",
      refEntity: "lease",
      refLabelField: "startDate",
      refOptionsQuery: "deposits:query:lease:options",
    });
  });

  const shopFields = (entity: EntityDefinition, names: string[]) =>
    fieldsOf(names, { entity, featureName: "shop" });

  test("a select field's optionsQuery and payload reach the view-model as selectOptionsQuery", () => {
    const payload = { modality: "text", provider: "anthropic" };
    const entity = entityOf({
      model: {
        type: "select",
        options: [],
        optionsQuery: "ai-foundation:query:model-options",
        optionsQueryPayload: payload,
      },
      mode: { type: "select", options: ["a", "b"] },
      bare: { type: "select", options: [], optionsQuery: "x:query:y" },
    });
    const [model, mode, bare] = shopFields(entity, ["model", "mode", "bare"]);
    expect(model?.selectOptionsQuery).toEqual({
      query: "ai-foundation:query:model-options",
      payload,
    });
    expect(mode?.selectOptionsQuery).toBeUndefined();
    expect(bare?.selectOptionsQuery).toEqual({ query: "x:query:y", payload: {} });
  });

  test("a select field's optionsAvailabilityQuery reaches the view-model next to its options", () => {
    const entity: EntityDefinition = {
      name: "entity",
      fields: {
        plan: {
          type: "select",
          options: ["free", "pro"],
          optionsAvailabilityQuery: "tiers:query:plan-availability",
        },
        mode: { type: "select", options: ["a"] },
      },
    };
    const [plan, mode] = shopFields(entity, ["plan", "mode"]);
    expect(plan?.options).toEqual(["free", "pro"]);
    expect(plan?.selectOptionsAvailabilityQuery).toEqual({
      query: "tiers:query:plan-availability",
      payload: {},
    });
    expect(mode?.selectOptionsAvailabilityQuery).toBeUndefined();
  });

  test("a multiSelect field's optionsAvailabilityQuery reaches the view-model, payload empty", () => {
    const entity: EntityDefinition = {
      name: "entity",
      fields: {
        roles: {
          type: "multiSelect",
          options: ["User", "Admin"],
          optionsAvailabilityQuery: "tenant:query:member-role-availability",
        },
        tags: { type: "multiSelect", options: ["x"] },
      },
    };
    const [roles, tags] = shopFields(entity, ["roles", "tags"]);
    expect(roles?.selectOptionsAvailabilityQuery).toEqual({
      query: "tenant:query:member-role-availability",
      payload: {},
    });
    expect(tags?.selectOptionsAvailabilityQuery).toBeUndefined();
  });

  test("a multiSelect field's optionsQuery and payload reach the view-model", () => {
    const entity: EntityDefinition = {
      name: "entity",
      fields: {
        scopes: {
          type: "multiSelect",
          options: [],
          optionsQuery: "demo:query:x",
          optionsQueryPayload: { a: "b" },
        },
        tags: { type: "multiSelect", options: ["x"] },
      },
    };
    const [scopes, tags] = shopFields(entity, ["scopes", "tags"]);
    expect(scopes?.selectOptionsQuery).toEqual({ query: "demo:query:x", payload: { a: "b" } });
    expect(tags?.selectOptionsQuery).toBeUndefined();
  });

  test("a projectionDetail field without refEntity metadata stays 'text', unchanged", () => {
    const field = firstField(["ip"], sessions(projectionPseudoEntity, { ip: "10.0.0.1" }));
    expect(field?.type).toBe("text");
    expect([field?.refEntity, field?.refFeature, field?.refLabelField]).toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

type RelatedListSpec = Extract<SectionSpec, { kind: "relatedList" }>;

describe("computeEditViewModel — relatedList passthrough", () => {
  const rowActions: readonly RowAction[] = [
    { id: "sync", label: "actions.sync", handler: "app:write:sync", payload: { pick: ["id"] } },
  ];
  const facets: RelatedListSpec["facets"] = [
    {
      field: "status",
      type: "select",
      label: "app:facet.status.label",
      options: [{ value: "active", label: "app:facet.status.active" }],
    },
  ];

  // Facet labels stay untranslated; the keys the spec leaves out must stay absent.
  test.each<
    [string, Pick<RelatedListSpec, "rowActions" | "searchable" | "facets" | "parentFilter">]
  >([
    ["rowActions pass through verbatim", { rowActions }],
    ["searchable and facets pass through untranslated", { searchable: true, facets }],
    ["parentFilter passes through verbatim", { parentFilter: { field: "orderId" } }],
    ["a section spec without any of them carries none", {}],
  ])("%s", (_name, spec) => {
    const vm = compute([
      {
        kind: "relatedList",
        title: "History",
        query: "app:query:history",
        columns: ["name", "status"],
        ...spec,
      },
    ]);
    const { rowActions, searchable, facets, parentFilter } = sectionOfKind(
      vm.sections[0],
      "relatedList",
    );
    expect<object>({ rowActions, searchable, facets, parentFilter }).toEqual(spec);
  });
});

describe("computeEditViewModel — writeForm sections (fw editable-detail-screens)", () => {
  type WriteFormSpec = Extract<SectionSpec, { kind: "writeForm" }>;

  type Declared = Pick<WriteFormSpec, "fieldDefs" | "fields">;
  type Texts = Partial<Pick<WriteFormSpec, "description" | "icon" | "submitLabel">>;

  function writeForm(spec: Declared & Texts) {
    const vm = compute([
      { kind: "writeForm", title: "Add note", handler: "orders:write:add-note", ...spec },
    ]);
    return sectionOfKind(vm.sections[0], "writeForm");
  }

  test("resolves the section's own fieldDefs/fields through the same per-field pipeline", () => {
    const section = writeForm({
      fieldDefs: { note: { type: "text", required: true } },
      fields: ["note"],
    });
    expect(section.handler).toBe("orders:write:add-note");
    expect(section.fields).toEqual([
      {
        field: "note",
        label: "orders:entity:__write-form-section__:field:note",
        type: "text",
        value: undefined,
        visible: true,
        readOnly: false,
        required: true,
      },
    ]);
  });

  test("required on a writeForm field comes from the section's fieldDefs, not the host entity", () => {
    // "notes" is optional on orderEntity; the section's own required declaration must win.
    const section = writeForm({
      fieldDefs: { notes: { type: "text", required: true } },
      fields: ["notes"],
    });
    expect(section.fields[0]?.required).toBe(true);
  });

  test("columns defaults to 1; icon/description/submitLabel are translated and passed through", () => {
    const section = writeForm({
      description: "orders:write-form.description",
      icon: "plus",
      fieldDefs: { note: { type: "text" } },
      fields: ["note"],
      submitLabel: "orders:write-form.submit",
    });
    expect(section.columns).toBe(1);
    expect(section.icon).toBe("plus");
    expect(section.description).toBe("orders:write-form.description");
    expect(section.submitLabel).toBe("orders:write-form.submit");
  });
});

describe("computeEditViewModel — extension section entityName override", () => {
  function extensionEntityName(entityName: string | undefined): string | undefined {
    const vm = compute([
      {
        kind: "extension",
        title: "Notes",
        component: { react: null },
        ...(entityName !== undefined && { entityName }),
      },
    ]);
    return sectionOfKind(vm.sections[0], "extension").entityName;
  }

  test("passes a regular override through, trimmed", () => {
    expect(extensionEntityName("lease")).toBe("lease");
    expect(extensionEntityName(" lease ")).toBe("lease");
  });

  test("blank override falls back to the host value (no entityName on the view model)", () => {
    expect(extensionEntityName("")).toBeUndefined();
    expect(extensionEntityName("   ")).toBeUndefined();
    expect(extensionEntityName(undefined)).toBeUndefined();
  });
});

describe("computeEditViewModel: writeExcludedFields", () => {
  const values = { customerName: "Acme", notes: "VIP", kind: "b2b" };
  const excluded = (mode?: "create" | "update") =>
    compute(
      [
        {
          groups: [
            { title: "Main", fields: ["customerName", "notes"] },
            { title: "Status", fields: ["kind"] },
          ],
        },
      ],
      {
        screen: { writeExcludedFields: { create: ["kind"], update: ["notes"] } },
        values,
        ...(mode !== undefined && { mode }),
      },
    );
  const readOnlyByField = (mode?: "create" | "update") =>
    asFields(excluded(mode).sections[0]).fields.map((f) => [f.field, f.readOnly]);

  test("create drops the create-excluded fields, and an emptied group with them", () => {
    const section = asFields(excluded("create").sections[0]);
    expect(section.fields.map((f) => f.field)).toEqual(["customerName", "notes"]);
    expect(section.fields.every((f) => !f.readOnly)).toBe(true);
    expect(section.groups?.map((g) => g.title)).toEqual(["Main"]);
  });

  test("update shows the update-excluded fields read-only, others stay editable", () => {
    expect(Object.fromEntries(readOnlyByField("update"))).toEqual({
      customerName: false,
      notes: true,
      kind: false,
    });
  });

  test("create hides a section and a group whose only fields are create-excluded", () => {
    const sections = compute(
      [
        { title: "Main", fields: ["customerName"] },
        { title: "Only kind", fields: ["kind"] },
        { title: "Grouped", groups: [{ title: "Kind group", fields: ["kind"] }] },
      ],
      { screen: { writeExcludedFields: { create: ["kind"] } }, values, mode: "create" },
    ).sections.map(asFields);
    expect(sections.map((s) => s.visible)).toEqual([true, false, false]);
    expect(sections[2]?.groups).toEqual([]);
  });

  test("without a mode no exclusion applies", () => {
    expect(readOnlyByField()).toEqual([
      ["customerName", false],
      ["notes", false],
      ["kind", false],
    ]);
  });
});

describe("computeEditViewModel — entityId on file fields", () => {
  const entity = entityOf({
    avatar: { type: "image" },
    gallery: { type: "images" },
    doc: { type: "file" },
    docs: { type: "files" },
    notes: { type: "text" },
  });
  const names = ["avatar", "gallery", "doc", "docs", "notes"];

  test("update mode puts the record id on image/images/file/files fields only", () => {
    const fields = fieldsOf(names, { entity, mode: "update", entityId: "rec-1" });
    const byName = byFieldName(fields);
    expect(names.map((name) => byName[name]?.entityId)).toStrictEqual([
      "rec-1",
      "rec-1",
      "rec-1",
      "rec-1",
      undefined,
    ]);
    expect(byName["docs"]?.entityType).toBe("order");
  });

  test("create mode (no entityId) leaves it off every field", () => {
    const ids = fieldsOf(names, { entity, mode: "create" }).map((field) => field.entityId);
    expect(ids).toEqual(names.map(() => undefined));
  });
});

describe("computeEditViewModel — conditional fields and file cells", () => {
  const isNotOk = { field: "result", eq: "not_ok" } as const;
  const withCondition = { field: "operation", eq: "with_condition" };
  const entity = entityOf({
    checkpoints: {
      type: "embedded",
      multiple: true,
      schema: {
        result: {
          type: "select",
          options: ["ok", "not_ok"],
          optionTones: { ok: "ok", not_ok: "bad" },
        },
        finding: { type: "text", visibleWhen: isNotOk, requiredWhen: isNotOk },
        photos: { type: "images", capture: "environment", maxCount: 3, accept: ["jpg"] },
      },
    },
    operation: { type: "select", options: ["yes", "with_condition"] },
    condition: { type: "text", visibleWhen: withCondition, requiredWhen: withCondition },
  });
  const build = (values: Record<string, unknown>) =>
    fieldsOf(["checkpoints", "operation", "condition"], {
      entity,
      values,
      featureName: "insp",
      entityId: "e1",
    });

  test("entity visibleWhen/requiredWhen drive the top-level field state", () => {
    const condition = (operation: string) => byFieldName(build({ operation }))["condition"];
    expect(condition("yes")?.visible).toBe(false);
    expect(condition("with_condition")).toMatchObject({ visible: true, required: true });
  });

  test("embedded cells carry conditions, tones, file hints and the upload target", () => {
    const field = build({ checkpoints: [] })[0];
    const byField = byFieldName(field?.embeddedListCells);
    expect(byField["finding"]).toMatchObject({ visibleWhen: isNotOk, requiredWhen: isNotOk });
    expect(byField["result"]?.optionTones).toEqual({ ok: "ok", not_ok: "bad" });
    expect(byField["photos"]).toMatchObject({
      type: "images",
      capture: "environment",
      maxCount: 3,
      accept: ["jpg"],
    });
    expect(field?.embeddedListUploadTarget).toMatchObject({ fieldName: "checkpoints" });
    expect(field).toMatchObject({ fieldName: "checkpoints", entityId: "e1" });
    expect(field?.entityType).toBeDefined();
  });
});

describe("computeEditViewModel — fieldTextEntities", () => {
  test("a field listed in fieldTextEntities takes label and option labels from that entity", () => {
    const field = firstField(["status"], {
      screen: { entity: "__action-form__", fieldTextEntities: { status: "order" } },
      entity: entityOf({ status: { type: "select", options: ["open", "done"] } }),
      translate: (key) => (key.startsWith("orders:entity:order:") ? `text(${key})` : key),
    });
    expect(field?.label).toBe("text(orders:entity:order:field:status)");
    expect(field?.optionLabels).toEqual({
      open: "text(orders:entity:order:field:status:option:open)",
      done: "text(orders:entity:order:field:status:option:done)",
    });
  });
});

test("a step list reads as erased instead of showing the raw marker", () => {
  const erased = PII_ERASED_SENTINEL;
  const steps = [{ title: erased, status: erased, description: erased }];
  const [section] = compute(
    [{ kind: "stepList", field: "steps", titleField: "customerName", subtitleField: "notes" }],
    { values: { customerName: erased, notes: erased, steps }, translate: prefixed },
  ).sections;
  const shown = "t:kumiko.pii.erased";
  const items = [{ title: shown, status: shown, description: shown }];
  expect(sectionOfKind(section, "stepList")).toMatchObject({
    title: shown,
    subtitle: shown,
    items,
  });
});

test("notBefore sets the field's lower bound once the other field has a value", () => {
  const entity = entityOf({
    from: { type: "timestamp" },
    to: { type: "timestamp", notBefore: "from" },
  });
  const minOf = (values: Record<string, unknown>) =>
    asFields(compute([{ fields: ["from", "to"] }], { entity, values }).sections[0]).fields[1]?.min;

  expect(minOf({ from: "" })).toBeUndefined();
  expect(minOf({ from: "2026-05-01T23:00:00Z" })).toBe("2026-05-01T23:00:00Z");
});
