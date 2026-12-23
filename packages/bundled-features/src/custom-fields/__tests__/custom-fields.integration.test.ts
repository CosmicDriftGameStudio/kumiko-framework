// Full-stack integration tests for the custom-fields bundle.
//
// Drives define→set→query→clear→delete-cascade through the real dispatcher +
// MSP pipeline + DB to verify the architecture end to end:
//   - r.defineEvent fires + MSP consumes + jsonb projection lands
//   - postQuery entity hook flattens customFields onto the API root
//   - fieldDefinition delete cascade-cleans orphan JSONB keys
//   - Multi-tenant isolation
//
// The pattern follows cap-counter.integration.ts: a probe feature with its own
// entity, wired via wireCustomFieldsFor.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { asRawClient, buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createEntityExecutor,
  createTextField,
  defineEntityListHandler,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createProjectionStateTable,
  rebuildProjection,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { fieldDefinitionAggregateId } from "../aggregate-id.ts";
import { fieldDefinitionExecutor } from "../executor.ts";
import { createCustomFieldsFeature } from "../feature.ts";
import { customFieldsField, wireCustomFieldsFor } from "../wire-for-entity.ts";

// --- Probe-Feature: a tenant-owned "property" entity with customFields ---

const propertyEntity = createEntity({
  name: "property",
  table: "read_t1_properties",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    customFields: customFieldsField(),
  },
});
const propertyTable = buildEntityTable(propertyEntity);

const propertyFeature = defineFeature("property-test", (r) => {
  r.entity(propertyEntity);
  r.requires({ features: ["custom-fields"] });
  wireCustomFieldsFor(r, "property", propertyTable);

  // Standard CRUD: create + list via entity-handlers. Pure test-probe.
  const { executor: propertyExecutor } = createEntityExecutor(propertyEntity);
  r.writeHandler({
    name: "property:create",
    schema: z.object({ id: z.string(), name: z.string() }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => {
      const payload = event.payload as { id: string; name: string };
      return propertyExecutor.create(
        { id: payload.id, name: payload.name, customFields: {} },
        event.user,
        ctx.db,
      );
    },
  });

  // A definition stored before define-tenant-field checked embedded sub-types; the stored
  // event has the same shape, only today's define payload schema would refuse it.
  r.writeHandler({
    name: "legacy-field-definition:seed",
    schema: z.object({ fieldKey: z.string(), serializedField: z.record(z.string(), z.unknown()) }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) =>
      fieldDefinitionExecutor.create(
        {
          id: fieldDefinitionAggregateId(event.user.tenantId, "property", event.payload.fieldKey),
          entityName: "property",
          fieldKey: event.payload.fieldKey,
          type: "embedded",
          required: false,
          searchable: false,
          displayOrder: 0,
          serializedField: JSON.stringify(event.payload.serializedField),
        },
        event.user,
        ctx.db,
      ),
  });

  r.queryHandler(
    defineEntityListHandler("property", propertyEntity, { access: { roles: ["TenantAdmin"] } }),
  );
});

// --- Stack ---

const customFieldsFeature = createCustomFieldsFeature();

const stack = setupTestStackForSuite(() => ({
  features: [customFieldsFeature, propertyFeature],
}));

beforeAll(async () => {
  await createProjectionStateTable(stack.db);
});

beforeEach(async () => {
  // Clean slate per test — event-log + entity-rows.
  await resetTestTables(stack.db, [
    eventsTable,
    "read_t1_properties",
    "read_custom_field_definitions",
  ]);
});

// --- Helpers ---

// TestUsers.admin has role "Admin", but these handlers require "TenantAdmin".
const admin = createTestUser({ roles: ["TenantAdmin"] });
const systemAdmin = createTestUser({ roles: ["SystemAdmin"] });
const systemScopedAdmin = createTestUser({ roles: ["TenantAdmin"], tenantId: SYSTEM_TENANT_ID });

const DEFINE_TENANT = "custom-fields:write:define-tenant-field";
const UPDATE_TENANT = "custom-fields:write:update-tenant-field";
const DELETE_TENANT = "custom-fields:write:delete-tenant-field";
const DEFINE_SYSTEM = "custom-fields:write:define-system-field";
const DELETE_SYSTEM = "custom-fields:write:delete-system-field";
const SET_VALUE = "custom-fields:write:set-custom-field";
const PROPERTY_PROJECTION = "property-test:projection:property-entity";

function definition(fieldKey: string, serializedField: Record<string, unknown>) {
  return {
    entityName: "property",
    fieldKey,
    serializedField,
    required: false,
    searchable: false,
    displayOrder: 0,
  };
}

const fieldRef = (fieldKey: string) => ({ entityName: "property", fieldKey });

function defineSerialized(fieldKey: string, serializedField: Record<string, unknown>) {
  return stack.http.writeOk(DEFINE_TENANT, definition(fieldKey, serializedField), admin);
}

const defineField = (fieldKey: string, type = "text") => defineSerialized(fieldKey, { type });

function defineErr(fieldKey: string, serializedField: Record<string, unknown>, user = admin) {
  return stack.http.writeErr(DEFINE_TENANT, definition(fieldKey, serializedField), user);
}

const deleteField = (fieldKey: string) =>
  stack.http.writeOk(DELETE_TENANT, fieldRef(fieldKey), admin);

const valuePayload = (entityId: string, fieldKey: string, value: unknown) => ({
  ...fieldRef(fieldKey),
  entityId,
  value,
});

const setValue = (entityId: string, fieldKey: string, value: unknown) =>
  stack.http.writeOk(SET_VALUE, valuePayload(entityId, fieldKey, value), admin);

const setErr = (entityId: string, fieldKey: string, value: unknown) =>
  stack.http.writeErr(SET_VALUE, valuePayload(entityId, fieldKey, value), admin);

const clearValue = (entityId: string, fieldKey: string) =>
  stack.http.writeOk(
    "custom-fields:write:clear-custom-field",
    { ...fieldRef(fieldKey), entityId },
    admin,
  );

const createProperty = (id: string, name: string) =>
  stack.http.writeOk("property-test:write:property:create", { id, name }, admin);

async function findProperty(id: string) {
  const { rows } = await stack.http.queryOk<{ rows: Array<Record<string, unknown>> }>(
    "property-test:query:property:list",
    {},
    admin,
  );
  return rows.find((r) => r["id"] === id);
}

const project = async () => {
  await stack.eventDispatcher?.runOnce();
};

async function rawRows<T>(sql: string, params: unknown[]) {
  return (await asRawClient(stack.db).unsafe(sql, params)) as ReadonlyArray<T>;
}

// Active definitions only: delete soft-deletes so a re-define can restore the stream.
async function countDefinitions(tenantId: string, fieldKey: string): Promise<number> {
  const rows = await rawRows<{ n: number }>(
    "SELECT count(*)::int AS n FROM read_custom_field_definitions WHERE tenant_id = $1 AND field_key = $2 AND is_deleted = FALSE",
    [tenantId, fieldKey],
  );
  return rows[0]?.n ?? 0;
}

async function fetchDefinitionRow(tenantId: string, fieldKey: string) {
  const rows = await rawRows<Record<string, unknown>>(
    "SELECT entity_name, field_key, type, required, searchable, display_order, serialized_field FROM read_custom_field_definitions WHERE tenant_id = $1 AND field_key = $2",
    [tenantId, fieldKey],
  );
  return rows[0];
}

async function storedField(fieldKey: string) {
  const row = await fetchDefinitionRow(admin.tenantId, fieldKey);
  return JSON.parse(String(row?.["serialized_field"])) as Record<string, unknown>;
}

// The persisted customField.set payload for (host aggregate, fieldKey), if any.
async function fetchSetEventPayload(aggregateId: string, fieldKey: string) {
  const rows = await rawRows<{ payload: unknown }>(
    "SELECT payload FROM kumiko_events WHERE aggregate_id = $1",
    [aggregateId],
  );
  const payloads = rows.map((r) =>
    typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload,
  ) as Array<Record<string, unknown>>;
  return payloads.find((p) => p?.["fieldKey"] === fieldKey);
}

async function countSetEvents(entityId: string): Promise<number> {
  const rows = await rawRows<{ n: number }>(
    "SELECT count(*)::int AS n FROM kumiko_events WHERE aggregate_id = $1 AND type = $2",
    [entityId, "custom-fields:event:custom-field-set"],
  );
  return rows[0]?.n ?? 0;
}

async function rawCustomFields(entityId: string): Promise<Record<string, unknown>> {
  const rows = await rawRows<{ custom_fields: unknown }>(
    "SELECT custom_fields FROM read_t1_properties WHERE id = $1",
    [entityId],
  );
  const cf = rows[0]?.custom_fields;
  return cf && typeof cf === "object" && !Array.isArray(cf) ? (cf as Record<string, unknown>) : {};
}

const causeMessageOf = (err: { details?: unknown }) =>
  (err.details as { causeMessage?: string } | undefined)?.causeMessage ?? "";

// --- Tests ---

describe("custom-fields integration — define + set + query roundtrip", () => {
  test("set → MSP → postQuery: customField value lands flat in entity response", async () => {
    const id = "11111111-1111-4000-8000-000000000001";
    await defineField("internalNumber");
    await createProperty(id, "Hofgarten 12");
    await setValue(id, "internalNumber", "X-2042");
    await project();

    const property = await findProperty(id);
    expect(property).toBeDefined();
    expect(property?.["internalNumber"]).toBe("X-2042");
  });

  test("clear: fieldKey gone from response after clear-custom-field", async () => {
    const id = "22222222-2222-4000-8000-000000000002";
    await defineField("vipFlag", "boolean");
    await createProperty(id, "BookStore");
    await setValue(id, "vipFlag", true);
    await project();
    expect((await findProperty(id))?.["vipFlag"]).toBe(true);

    await clearValue(id, "vipFlag");
    await project();
    expect((await findProperty(id))?.["vipFlag"]).toBeUndefined();
  });

  test("multiple fields on same entity: all merge flat", async () => {
    const id = "33333333-3333-4000-8000-000000000003";
    await defineField("vendor");
    await defineField("tier", "number");
    await createProperty(id, "MultiField");
    await setValue(id, "vendor", "Hetzner");
    await setValue(id, "tier", 2);
    await project();

    const property = await findProperty(id);
    expect(property?.["vendor"]).toBe("Hetzner");
    expect(property?.["tier"]).toBe(2);
  });

  test("entity without customField values: still queryable (no postQuery breakage)", async () => {
    const id = "44444444-4444-4000-8000-000000000004";
    await createProperty(id, "NoCustomFields");

    expect((await findProperty(id))?.["name"]).toBe("NoCustomFields");
  });
});

describe("custom-fields integration — fieldDefinition-delete cascade", () => {
  test("fieldDef-delete: orphan values removed from all entity-rows", async () => {
    const id = "55555555-5555-4000-8000-000000000005";
    await defineField("ephemeral");
    await createProperty(id, "WillLoseField");
    await setValue(id, "ephemeral", "doomed");
    await project();
    expect((await findProperty(id))?.["ephemeral"]).toBe("doomed");

    await deleteField("ephemeral");
    await project();

    const property = await findProperty(id);
    expect(property?.["ephemeral"]).toBeUndefined();
    expect(property?.["name"]).toBe("WillLoseField");
  });
});

describe("custom-fields integration — Last-Wins on concurrent set", () => {
  test("two sequential sets on same field: last value wins", async () => {
    const id = "66666666-6666-4000-8000-000000000006";
    await defineField("status");
    await createProperty(id, "StatusEntity");

    await setValue(id, "status", "draft");
    await setValue(id, "status", "published");
    await project();

    expect((await findProperty(id))?.["status"]).toBe("published");
  });
});

// feature.test.ts only covers registration shape; these drive the handler bodies.
describe("custom-fields integration — define/delete handler coverage (B1)", () => {
  test("re-defining the same tenant-field → 409 (deterministic aggregate-id conflict)", async () => {
    await defineField("color");
    const err = await defineErr("color", { type: "text" });
    expect(err.httpStatus).toBe(409);
    // Only the first define produced a row.
    expect(await countDefinitions(admin.tenantId, "color")).toBe(1);
  });

  test("define-tenant-field rejects a caller whose tenant IS the system tenant", async () => {
    const err = await defineErr("leaky", { type: "text" }, systemScopedAdmin);
    // The guard throws a plain Error (500); its message rules out an unrelated 5xx.
    expect(err.httpStatus).toBe(500);
    expect(err.code).toBe("internal_error");
    expect(causeMessageOf(err)).toContain("define-system-field");
    expect(await countDefinitions(SYSTEM_TENANT_ID, "leaky")).toBe(0);
  });

  test("define-system-field → delete-system-field roundtrip (SystemAdmin, system scope)", async () => {
    const def = definition("vendorTag", { type: "text" });
    const defineRes = await stack.http.writeOk(DEFINE_SYSTEM, def, systemAdmin);
    expect(defineRes).toBeDefined();
    expect(await countDefinitions(SYSTEM_TENANT_ID, "vendorTag")).toBe(1);
    await stack.http.writeOk(DELETE_SYSTEM, fieldRef("vendorTag"), systemAdmin);
    expect(await countDefinitions(SYSTEM_TENANT_ID, "vendorTag")).toBe(0);

    const events = await selectMany<{ type: string; tenantId: string; createdBy: string }>(
      stack.db,
      eventsTable,
      { aggregateId: fieldDefinitionAggregateId(SYSTEM_TENANT_ID, "property", "vendorTag") },
    );
    const definitionEvents = events.filter((event) => event.type.startsWith("field-definition."));
    expect(definitionEvents).toHaveLength(2);
    expect(definitionEvents.every((event) => event.tenantId === SYSTEM_TENANT_ID)).toBe(true);
    expect(definitionEvents.every((event) => event.createdBy === systemAdmin.id)).toBe(true);
  });
});

// The aggregate id is deterministic, so a re-define hits the deleted stream and must revive it.
describe("custom-fields integration — define resurrection (B1)", () => {
  test("tenant: define → delete → re-define same fieldKey succeeds with the new payload", async () => {
    await defineField("recur");
    expect(await countDefinitions(admin.tenantId, "recur")).toBe(1);

    await deleteField("recur");
    expect(await countDefinitions(admin.tenantId, "recur")).toBe(0);

    await defineField("recur", "number");
    expect(await countDefinitions(admin.tenantId, "recur")).toBe(1);
    expect((await fetchDefinitionRow(admin.tenantId, "recur"))?.["type"]).toBe("number");
  });

  test("system: define → delete → re-define same fieldKey succeeds", async () => {
    const def = definition("vendorRecur", { type: "text" });
    await stack.http.writeOk(DEFINE_SYSTEM, def, systemAdmin);
    await stack.http.writeOk(DELETE_SYSTEM, fieldRef("vendorRecur"), systemAdmin);
    expect(await countDefinitions(SYSTEM_TENANT_ID, "vendorRecur")).toBe(0);

    await stack.http.writeOk(DEFINE_SYSTEM, def, systemAdmin);
    expect(await countDefinitions(SYSTEM_TENANT_ID, "vendorRecur")).toBe(1);
  });
});

describe("custom-fields integration — no PII: `sensitive` rejected, every value in the log", () => {
  test("define-tenant-field with `sensitive` is rejected at the schema boundary", async () => {
    const err = await defineErr("taxId", { type: "text", sensitive: true });
    expect(err.httpStatus).toBe(400);
    expect(err.code).toBe("validation_error");
    // Zod messages are sanitised to i18n keys, so only the issue path identifies the reject.
    expect(JSON.stringify(err.details)).toContain('"serializedField"');
  });

  test("every set carries its value in the event log", async () => {
    const id = "aaaaaaaa-aaaa-4000-8000-0000000000a2";
    await defineField("publicNote");
    await createProperty(id, "Public Prop");
    await setValue(id, "publicNote", "visible");

    expect((await fetchSetEventPayload(id, "publicNote"))?.["value"]).toBe("visible");
  });
});

describe("custom-fields integration — registry facade: getMultiStreamProjectionFeature", () => {
  test("resolves the owning feature name for a registered multi-stream projection", () => {
    const qualifiedName = "custom-fields:projection:host-values";

    expect(stack.registry.getAllMultiStreamProjections().has(qualifiedName)).toBe(true);
    expect(stack.registry.getMultiStreamProjectionFeature(qualifiedName)).toBe("custom-fields");
    // Missing MSP → undefined, not a fallback string: server.ts only spreads a defined value.
    expect(
      stack.registry.getMultiStreamProjectionFeature("does-not-exist:projection:nope"),
    ).toBeUndefined();
  });
});

describe("custom-fields integration — value validation (Builder-Reuse)", () => {
  const INVALID = { reason: "custom_field_value_invalid" };

  // No event means the projection stays type-safe.
  test.each<[string, string, string, string]>([
    ["number", "count", "77777777-7777-4000-8000-000000000007", "not-a-number"],
    ["boolean", "flag", "99999999-9999-4000-8000-000000000009", "yes"],
  ])(
    "%s type mismatch → 422, no event emitted, no jsonb key after projection",
    async (type, fieldKey, id, wrongValue) => {
      await defineField(fieldKey, type);
      await createProperty(id, "TypeMismatch");

      const err = await setErr(id, fieldKey, wrongValue);
      expect(err.httpStatus).toBe(422);
      expect(err.code).toBe("unprocessable");
      expect(err.details).toMatchObject(INVALID);
      expect(await countSetEvents(id)).toBe(0);

      await project();
      expect(await rawCustomFields(id)).not.toHaveProperty(fieldKey);
    },
  );

  test("matching values pass — number/text/boolean land correctly", async () => {
    const id = "88888888-8888-4000-8000-000000000008";
    await defineField("count", "number");
    await defineField("label");
    await defineField("active", "boolean");
    await createProperty(id, "Valid");

    await setValue(id, "count", 42);
    await setValue(id, "label", "ok");
    await setValue(id, "active", true);
    await project();

    const row = await findProperty(id);
    expect(row?.["count"]).toBe(42);
    expect(row?.["label"]).toBe("ok");
    expect(row?.["active"]).toBe(true);
  });

  // The value schema strips required/maxLength/format, so it collapses to a bare string.
  test("required-text accepts empty + over-maxLength strings (constraint-keys stripped)", async () => {
    const id = "bbbbbbbb-bbbb-4000-8000-00000000000b";
    await defineSerialized("note", {
      type: "text",
      required: true,
      maxLength: 5,
      format: "email",
    });
    await createProperty(id, "TypeOnly");

    await setValue(id, "note", "");
    await setValue(id, "note", "not-an-email-and-way-too-long");
    await project();

    expect(await rawCustomFields(id)).toMatchObject({ note: "not-an-email-and-way-too-long" });
  });

  test("money takes only integer minor units in the definition's currency", async () => {
    const id = "12121212-1212-4000-8000-000000000012";
    await defineSerialized("budget", { type: "money", currency: "EUR" });
    await createProperty(id, "MoneyContract");

    for (const rejected of [
      { amount: 12.5, currency: "EUR" },
      { amount: 2 ** 60, currency: "EUR" },
      { amount: 1250, currency: "GBP" },
    ]) {
      const err = await setErr(id, "budget", rejected);
      expect(err.httpStatus).toBe(422);
      expect(err.details).toMatchObject({ ...INVALID, fieldKey: "budget", fieldType: "money" });
    }
    expect(await countSetEvents(id)).toBe(0);

    await setValue(id, "budget", { amount: 1250, currency: "EUR" });
    await project();
    expect(await rawCustomFields(id)).toMatchObject({ budget: { amount: 1250, currency: "EUR" } });
  });

  // `default` is stripped from the value schema, and a matching value must still pass.
  // embedded exercises the z.object(...) dispatch built from the sub-field schema.
  test.each<[string, string, string, Record<string, unknown>, unknown, unknown]>([
    [
      "default-having field validates as plain type (default-key stripped)",
      "cccccccc-cccc-4000-8000-00000000000c",
      "score",
      { type: "number", default: 0 },
      "not-a-number",
      7,
    ],
    [
      "embedded field rejects a non-object value",
      "aaaaaaaa-aaaa-4000-8000-00000000000a",
      "geo",
      { type: "embedded", schema: { city: { type: "text", required: true } } },
      "not-an-object",
      { city: "Bonn" },
    ],
  ])("%s → 422, no event", async (_case, id, fieldKey, serializedField, wrong, matching) => {
    await defineSerialized(fieldKey, serializedField);
    await createProperty(id, "RejectThenAccept");

    const err = await setErr(id, fieldKey, wrong);
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject(INVALID);
    expect(await countSetEvents(id)).toBe(0);

    await setValue(id, fieldKey, matching);
    await project();
    expect(await rawCustomFields(id)).toMatchObject({ [fieldKey]: matching });
  });

  // A missing value would bind as jsonb NULL, and a field default must not be silently
  // applied either: clear-custom-field is the way to remove a value.
  test.each<[string, string, string, Record<string, unknown>]>([
    ["plain field", "11111111-2222-4000-8000-00000000000e", "label", { type: "text" }],
    [
      "default-having field",
      "22222222-3333-4000-8000-00000000000f",
      "rank",
      { type: "number", default: 0 },
    ],
  ])(
    "%s: missing value → 400 validation_error, no event",
    async (_case, id, fieldKey, serializedField) => {
      await defineSerialized(fieldKey, serializedField);
      await createProperty(id, "MissingValue");

      const err = await stack.http.writeErr(
        SET_VALUE,
        { ...fieldRef(fieldKey), entityId: id },
        admin,
      );
      expect(err.httpStatus).toBe(400);
      expect(err.code).toBe("validation_error");
      expect(err.details).toMatchObject({ fields: [{ path: "value" }] });
      expect(await countSetEvents(id)).toBe(0);
    },
  );

  test("embedded: an empty sub-field schema is refused and an undeclared key never lands", async () => {
    const id = "aaaaaaaa-aaaa-4000-8000-00000000000b";
    const emptySchemaErr = await defineErr("anything", { type: "embedded", schema: {} });
    expect(emptySchemaErr.httpStatus).toBe(400);
    expect(emptySchemaErr.code).toBe("validation_error");

    await defineSerialized("site", { type: "embedded", schema: { city: { type: "text" } } });
    await createProperty(id, "EmbeddedExtraKey");

    const err = await setErr(id, "site", { city: "Bonn", blob: { nested: "x" } });
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject(INVALID);
    expect(await countSetEvents(id)).toBe(0);
  });
});

describe("custom-fields integration — update-tenant-field (Bug-Bash D2)", () => {
  const updateField = (fieldKey: string, overrides: Record<string, unknown>) =>
    stack.http.writeOk(
      UPDATE_TENANT,
      { ...definition(fieldKey, { type: "text" }), ...overrides },
      admin,
    );

  const updateErr = (payload: Record<string, unknown>, user = admin) =>
    stack.http.writeErr(UPDATE_TENANT, payload, user);

  const rowOf = (fieldKey: string) => fetchDefinitionRow(admin.tenantId, fieldKey);

  test("define → update ersetzt Spalten + serializedField-Inhalt (Projektion)", async () => {
    await defineField("priority", "number");
    await updateField("priority", {
      serializedField: { type: "number", min: 0, max: 10 },
      required: true,
      searchable: true,
      displayOrder: 7,
      label: { de: "Priorität", en: "Priority" },
    });

    const row = await rowOf("priority");
    expect(row).toBeDefined();
    expect(row?.["type"]).toBe("number");
    expect(row?.["required"]).toBe(true);
    expect(row?.["searchable"]).toBe(true);
    expect(Number(row?.["display_order"])).toBe(7);
    // The update path flattens compound types differently from create, so check the contents.
    const sf = await storedField("priority");
    expect(sf["min"]).toBe(0);
    expect(sf["max"]).toBe(10);
    expect(sf["label"]).toEqual({ de: "Priorität", en: "Priority" });
  });

  test("update without a label removes an existing label (full-replacement semantics)", async () => {
    await defineField("weight", "number");
    await updateField("weight", {
      serializedField: { type: "number" },
      label: { de: "Gewicht", en: "Weight" },
    });

    await updateField("weight", { serializedField: { type: "number" } });

    expect((await storedField("weight"))["label"]).toBeUndefined();
  });

  test("two sequential updates without version_conflict (skipOptimisticLock)", async () => {
    await defineField("stage");
    await updateField("stage", { displayOrder: 1 });
    await updateField("stage", { displayOrder: 2 });
    expect(Number((await rowOf("stage"))?.["display_order"])).toBe(2);
  });

  test("update of a non-existent definition → 404", async () => {
    const err = await updateErr(definition("ghost", { type: "text" }));
    expect(err.httpStatus).toBe(404);
  });

  test("type change → 422 field_type_immutable, existing data unchanged", async () => {
    await defineField("color");
    const err = await updateErr(definition("color", { type: "number" }));
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({
      reason: "field_type_immutable",
      currentType: "text",
      requestedType: "number",
    });
    expect((await rowOf("color"))?.["type"]).toBe("text");
  });

  test("update without serializedField.type → 200, stored type remains and is still in serializedField", async () => {
    await defineField("budget", "number");
    await updateField("budget", {
      serializedField: { min: 0, max: 10 },
      label: { de: "Budget", en: "Budget" },
    });

    expect((await rowOf("budget"))?.["type"]).toBe("number");
    const sf = await storedField("budget");
    expect(sf["type"]).toBe("number");
    expect(sf["max"]).toBe(10);

    const propertyId = "22222222-2222-4000-8000-000000000001";
    await createProperty(propertyId, "Budget-Haus");
    await setValue(propertyId, "budget", 5);
    const err = await setErr(propertyId, "budget", 11);
    expect(err.httpStatus).toBe(422);
    expect(err.code).toBe("unprocessable");
    expect(err.details).toMatchObject({
      reason: "custom_field_value_invalid",
      fieldKey: "budget",
    });
    // The boundary value still passes, so the rejection comes from the stored max.
    await setValue(propertyId, "budget", 10);
  });

  test("define-tenant-field without serializedField.type → validation error, nothing stored", async () => {
    const err = await defineErr("typeless", { required: true });
    expect(err.httpStatus).toBe(400);
    expect(await rowOf("typeless")).toBeUndefined();
  });

  test("Cross-tenant: foreign (entityName,fieldKey) → 404, owner definition unchanged", async () => {
    await defineField("secret");
    // Explicit foreign tenant: without tenantId createTestUser uses the same tenant as admin.
    const otherAdmin = createTestUser({
      roles: ["TenantAdmin"],
      tenantId: "00000000-0000-4000-8000-000000000099",
    });
    const payload = { ...definition("secret", { type: "text" }), required: true };
    const err = await updateErr(payload, otherAdmin);
    // The aggregate id is derived from otherAdmin.tenantId, so it matches nothing.
    expect(err.httpStatus).toBe(404);
    expect((await rowOf("secret"))?.["required"]).toBe(false);
  });

  test("update-tenant-field rejects a caller whose tenant IS the system tenant", async () => {
    const err = await updateErr(definition("leaky", { type: "text" }), systemScopedAdmin);
    // The guard throws a plain Error (500); pin its message as in the define-guard test.
    expect(err.httpStatus).toBe(500);
    expect(causeMessageOf(err)).toContain("update-tenant-field");
  });

  test("an embedded update without type and schema is refused, the stored sub-fields stay", async () => {
    const citySchema = { city: { type: "text", required: true } };
    await stack.http.writeOk(
      DEFINE_TENANT,
      { ...fieldRef("address"), serializedField: { type: "embedded", schema: citySchema } },
      admin,
    );

    const err = await updateErr({
      ...fieldRef("address"),
      serializedField: {},
      displayOrder: 3,
    });
    expect(err.httpStatus).toBe(400);
    expect(err.code).toBe("validation_error");
    expect((await storedField("address"))["schema"]).toEqual(citySchema);
  });

  const legacySchema = { blob: { type: "json" } };

  const seedLegacyEmbeddedDefinition = (fieldKey: string) =>
    stack.http.writeOk(
      "property-test:write:legacy-field-definition:seed",
      { fieldKey, serializedField: { type: "embedded", schema: legacySchema } },
      admin,
    );

  test("a stored embedded definition with a sub-type refused today can still be relabelled and reordered", async () => {
    await seedLegacyEmbeddedDefinition("legacyExtra");

    await updateField("legacyExtra", {
      serializedField: { type: "embedded", schema: legacySchema },
      displayOrder: 4,
      label: { de: "Zusatz", en: "Extra" },
    });

    expect(Number((await rowOf("legacyExtra"))?.["display_order"])).toBe(4);
    const sf = await storedField("legacyExtra");
    expect(sf["schema"]).toEqual(legacySchema);
    expect(sf["label"]).toEqual({ de: "Zusatz", en: "Extra" });
  });

  test("a changed sub-field schema with a sub-type refused today is still refused", async () => {
    await seedLegacyEmbeddedDefinition("legacyChanged");

    const err = await updateErr({
      ...fieldRef("legacyChanged"),
      serializedField: { schema: { ...legacySchema, note: { type: "json" } } },
    });
    expect(err.httpStatus).toBe(400);
    expect(err.code).toBe("validation_error");
    expect((await storedField("legacyChanged"))["schema"]).toEqual(legacySchema);
  });
});

describe("custom-fields integration — official host-entity rebuild", () => {
  const rebuild = () =>
    rebuildProjection(PROPERTY_PROJECTION, { db: stack.db, registry: stack.registry });

  // A full rebuild of the host projection must not reset custom_fields to '{}'.
  test("rebuildProjection replays customField.set/cleared + fieldDefinition.deleted", async () => {
    await defineField("color");
    await defineField("doomed");
    const id = "dddddddd-dddd-4000-8000-00000000000d";
    await createProperty(id, "RebuildOfficial");
    await setValue(id, "color", "blue");
    await setValue(id, "doomed", "bye");
    // fieldDefinition.deleted reaches the rebuild through the extra "field-definition" source.
    await deleteField("doomed");
    await project();

    let row = await findProperty(id);
    expect(row?.["color"]).toBe("blue");
    expect(row?.["doomed"]).toBeUndefined();

    const result = await rebuild();
    expect(result.eventsProcessed).toBeGreaterThan(0);

    row = await findProperty(id);
    expect(row?.["name"]).toBe("RebuildOfficial");
    expect(row?.["color"]).toBe("blue");
    expect(row?.["doomed"]).toBeUndefined();
  });

  test("clear-custom-field removal survives the official rebuild", async () => {
    await defineField("flag");
    await defineField("keep");
    const id = "eeeeeeee-eeee-4000-8000-00000000000e";
    await createProperty(id, "ClearSurvives");
    await setValue(id, "flag", "on");
    await setValue(id, "keep", "yes");
    await clearValue(id, "flag");
    await project();

    await rebuild();

    const row = await findProperty(id);
    // The control field proves the rebuild replayed the set events; {} would pass trivially.
    expect(row?.["keep"]).toBe("yes");
    expect(row?.["flag"]).toBeUndefined();
    expect(row?.["name"]).toBe("ClearSurvives");
  });
});
