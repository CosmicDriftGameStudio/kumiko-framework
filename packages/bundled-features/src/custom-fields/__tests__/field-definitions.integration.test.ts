// Field definitions: define, update and delete in tenant and system scope, and their audit trail.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { seedRowViaEventStore, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { AuditQueries } from "../../audit/web/constants.ts";
import { fieldDefinitionAggregateId } from "../aggregate-id.ts";
import { fieldDefinitionTable } from "../executor.ts";
import { customFieldsSuite, definition, fieldOf, SET_EVENT } from "./custom-fields-stage.ts";

const { stack, as, definitions, setEvents } = customFieldsSuite();

const systemAdmin = as(userOfNewTenant(["SystemAdmin"]));
const adminOfSystemTenant = as(
  createTestUser({ roles: ["TenantAdmin"], tenantId: SYSTEM_TENANT_ID }),
);

const stored = (type: string, changes: Record<string, unknown> = {}) => ({
  type,
  required: false,
  searchable: false,
  displayOrder: 0,
  serializedField: { type },
  ...changes,
});

const INVALID = { httpStatus: 400, code: "validation_error" };

describe("define and delete", () => {
  test("a second define conflicts, after a delete the key takes a new type", async () => {
    const admin = as();
    const { tenantId } = admin.user;
    await admin.define("color");
    expect((await admin.refusal("define-tenant-field", definition("color"))).httpStatus).toBe(409);
    expect(await definitions("color", tenantId)).toEqual([stored("text")]);

    await admin.deleteField("color");
    expect(await definitions("color", tenantId)).toEqual([]);

    await admin.define("color", { type: "number" });
    expect(await definitions("color", tenantId)).toEqual([stored("number")]);
  });

  test("a system field is defined, deleted and defined again in the system tenant", async () => {
    const vendorTag = { entityName: "property", fieldKey: "vendorTag" };
    await systemAdmin.write("define-system-field", definition("vendorTag"));
    expect(await definitions("vendorTag", SYSTEM_TENANT_ID)).toEqual([stored("text")]);
    await systemAdmin.write("delete-system-field", vendorTag);
    expect(await definitions("vendorTag", SYSTEM_TENANT_ID)).toEqual([]);

    const aggregateId = fieldDefinitionAggregateId(SYSTEM_TENANT_ID, "property", "vendorTag");
    type EventRow = { type: string; tenantId: string; createdBy: string };
    const events = await selectMany<EventRow>(
      stack.db,
      eventsTable,
      { aggregateId },
      { orderBy: { col: "id", direction: "asc" } },
    );
    const by = { tenantId: SYSTEM_TENANT_ID, createdBy: systemAdmin.user.id };
    expect(events.filter(({ type }) => type.startsWith("field-definition."))).toMatchObject([
      { type: "field-definition.created", ...by },
      { type: "field-definition.deleted", ...by },
    ]);

    await systemAdmin.write("define-system-field", definition("vendorTag"));
    expect(await definitions("vendorTag", SYSTEM_TENANT_ID)).toEqual([stored("text")]);
  });

  // The guard throws a plain Error (500); its message rules out an unrelated one.
  test.each([
    ["define-tenant-field", "use define-system-field"],
    ["update-tenant-field", "update-tenant-field"],
  ])("%s refuses a caller of the system tenant", async (command, message) => {
    expect(await adminOfSystemTenant.refusal(command, definition("leaky"))).toMatchObject({
      httpStatus: 500,
      code: "internal_error",
      details: { causeMessage: expect.stringContaining(message) },
    });
    expect(await definitions("leaky", SYSTEM_TENANT_ID)).toEqual([]);
  });

  test.each([
    ["the former `sensitive` key", { type: "text", sensitive: true }],
    ["no type", { required: true }],
    ["an embedded type without sub-fields", { type: "embedded", schema: {} }],
  ])("a serializedField with %s is refused and not stored", async (_, serializedField) => {
    const admin = as();
    const err = await admin.refusal("define-tenant-field", definition("bad", serializedField));
    expect(err).toMatchObject(INVALID);
    // Zod messages are sanitised to i18n keys, so only the issue path identifies the refusal.
    expect(JSON.stringify(err.details)).toContain('"serializedField');
    expect(await definitions("bad", admin.user.tenantId)).toEqual([]);
  });

  const plainNoteField = fieldOf("22222222-2222-4000-8000-000000000002", "tag", "plain-note");
  const plainNoteDefinition = definition("tag", { type: "text" }, { entityName: "plain-note" });
  test.each([
    ["define-tenant-field", as(), plainNoteDefinition],
    ["define-system-field", systemAdmin, plainNoteDefinition],
    ["set-custom-field", as(), { ...plainNoteField, value: "x" }],
    ["clear-custom-field", as(), plainNoteField],
  ])("%s refuses an entity that is not wired", async (command, user, payload) => {
    expect(await user.refusal(command, payload)).toMatchObject({
      code: "unprocessable",
      details: { reason: "custom_fields_entity_not_wired" },
    });
  });
});

describe("update-tenant-field", () => {
  test("replaces every column, and an omitted label is removed", async () => {
    const admin = as();
    const { tenantId } = admin.user;
    const label = { de: "Priorität", en: "Priority" };
    const flags = { required: true, searchable: true, displayOrder: 7 };
    const range = { type: "number", min: 0, max: 10 };
    await admin.define("priority", { type: "number" });
    await admin.update("priority", range, { ...flags, label });
    expect(await definitions("priority", tenantId)).toEqual([
      stored("number", { ...flags, serializedField: { ...range, label } }),
    ]);

    // Without a version: two updates in a row do not conflict.
    await admin.update("priority", { type: "number" }, { displayOrder: 2 });
    expect(await definitions("priority", tenantId)).toEqual([
      stored("number", { displayOrder: 2 }),
    ]);
  });

  test("another type is refused, an unknown or foreign key is not found", async () => {
    const admin = as();
    await admin.define("color");
    const asNumber = definition("color", { type: "number" });
    expect(await admin.refusal("update-tenant-field", asNumber)).toMatchObject({
      httpStatus: 422,
      details: {
        reason: "field_type_immutable",
        currentType: "text",
        requestedType: "number",
      },
    });
    const ghost = await admin.refusal("update-tenant-field", definition("ghost"));
    expect(ghost.httpStatus).toBe(404);
    const required = definition("color", { type: "text" }, { required: true });
    expect((await as().refusal("update-tenant-field", required)).httpStatus).toBe(404);
    expect(await definitions("color", admin.user.tenantId)).toEqual([stored("text")]);
  });

  test("without a type the stored one stays, and the new range applies to values", async () => {
    const admin = as();
    await admin.define("budget", { type: "number" });
    const label = { de: "Budget", en: "Budget" };
    await admin.update("budget", { min: 0, max: 10 }, { label });
    expect(await definitions("budget", admin.user.tenantId)).toEqual([
      stored("number", { serializedField: { type: "number", min: 0, max: 10, label } }),
    ]);

    const id = await admin.create();
    await admin.setValue(id, "budget", 5);
    const tooMuch = { ...fieldOf(id, "budget"), value: 11 };
    expect(await admin.refusal("set-custom-field", tooMuch)).toMatchObject({
      httpStatus: 422,
      code: "unprocessable",
      details: { reason: "custom_field_value_invalid", fieldKey: "budget" },
    });
    // The boundary still passes, so the refusal comes from the stored max.
    await admin.setValue(id, "budget", 10);
    expect((await setEvents(id)).map(({ value }) => value)).toEqual([5, 10]);
  });

  test("an embedded field without a schema is refused and keeps its sub-fields", async () => {
    const admin = as();
    const address = { type: "embedded", schema: { city: { type: "text", required: true } } };
    // Only the keys without which a define is refused: the flags have defaults.
    const identity = { entityName: "property", fieldKey: "address" };
    await admin.write("define-tenant-field", { ...identity, serializedField: address });
    const withoutSchema = { ...identity, serializedField: {}, displayOrder: 3 };
    expect(await admin.refusal("update-tenant-field", withoutSchema)).toMatchObject(INVALID);
    expect(await definitions("address", admin.user.tenantId)).toEqual([
      stored("embedded", { serializedField: address }),
    ]);
  });

  test("a stored sub-type refused today can be relabelled, but not joined by another", async () => {
    const admin = as();
    const { tenantId } = admin.user;
    const legacy = { type: "embedded", schema: { blob: { type: "json" } } };
    await seedRowViaEventStore(stack.db, fieldDefinitionTable, {
      ...definition("legacy"),
      id: fieldDefinitionAggregateId(tenantId, "property", "legacy"),
      tenantId,
      type: "embedded",
      serializedField: JSON.stringify(legacy),
    });

    const label = { de: "Zusatz", en: "Extra" };
    await admin.update("legacy", legacy, { displayOrder: 4, label });
    const relabelled = stored("embedded", {
      displayOrder: 4,
      serializedField: { ...legacy, label },
    });
    expect(await definitions("legacy", tenantId)).toEqual([relabelled]);

    const extended = { schema: { ...legacy.schema, note: { type: "json" } } };
    const refused = await admin.refusal("update-tenant-field", definition("legacy", extended));
    expect(refused).toMatchObject(INVALID);
    expect(await definitions("legacy", tenantId)).toEqual([relabelled]);
  });
});

describe("audit log", () => {
  // TenantAdmin manages fields, Admin reads the audit log.
  const newAuditor = () => as(userOfNewTenant(["TenantAdmin", "Admin"]));

  async function audited({ user }: ReturnType<typeof as>, aggregateType: string) {
    type AuditRow = {
      type: string;
      aggregateId: string;
      createdBy: string;
      payload: Record<string, unknown> | null;
    };
    const { rows } = await stack.http.queryOk<{ rows: readonly AuditRow[] }>(
      AuditQueries.list,
      { aggregateType },
      user,
    );
    return rows.toReversed();
  }

  test("lists define, set, clear and delete with their author and payload", async () => {
    const admin = newAuditor();
    await admin.define("code");
    const id = await admin.create();
    await admin.setValue(id, "code", "X-42");
    await admin.clearValue(id, "code");
    await admin.deleteField("code");

    const createdBy = String(admin.user.id);
    const onRow = { aggregateId: id, createdBy };
    expect(await audited(admin, "property")).toMatchObject([
      { type: "property.created", ...onRow },
      { type: SET_EVENT, ...onRow, payload: { fieldKey: "code", value: "X-42" } },
      {
        type: "custom-fields:event:custom-field-cleared",
        ...onRow,
        payload: { fieldKey: "code" },
      },
    ]);
    expect(await audited(admin, "field-definition")).toMatchObject([
      { type: "field-definition.created", createdBy, payload: { fieldKey: "code" } },
      { type: "field-definition.deleted", createdBy },
      {
        type: "custom-fields:event:field-definition-deleted",
        createdBy,
        payload: { fieldKey: "code", entityName: "property" },
      },
    ]);
  });

  test("never lists the definitions of another tenant", async () => {
    await newAuditor().define("leakyField");
    // Its own field: an empty answer would otherwise pass as isolated.
    const other = newAuditor();
    await other.define("ownField");
    const rows = await audited(other, "field-definition");
    expect(rows.map(({ payload }) => payload?.["fieldKey"])).toEqual(["ownField"]);
  });
});
