// Per-field fieldAccess.write enforcement for set/clear handlers.
//
// Verifies that when a fieldDefinition carries
// `serializedField.fieldAccess.write = [<role>, ...]`, the set and clear
// handlers reject calls whose user lacks any of the listed roles — even
// when handler-level RBAC (TenantAdmin/TenantMember) admits them.
//
// Inverse: when fieldAccess.write is absent or empty, the handlers behave
// exactly as before (no extra gate) — the existing roundtrip-test suite
// stays green, and we add an explicit covers-the-no-op-path test here too.

import { beforeEach, describe, expect, test } from "bun:test";

import { asRawClient, buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createEntityExecutor,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createCustomFieldsFeature } from "../feature.ts";
import { customFieldsField, wireCustomFieldsFor } from "../wire-for-entity.ts";

const propertyEntity = createEntity({
  name: "property",
  table: "read_t15b_properties",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    customFields: customFieldsField(),
  },
});
const propertyTable = buildEntityTable(propertyEntity);

const propertyFeature = defineFeature("property-t15b", (r) => {
  r.entity(propertyEntity);
  r.requires({ features: ["custom-fields"] });
  wireCustomFieldsFor(r, "property", propertyTable);

  const { executor } = createEntityExecutor(propertyEntity);
  r.writeHandler({
    name: "property:create",
    schema: z.object({ id: z.string(), name: z.string() }),
    access: { roles: ["TenantAdmin", "TenantMember"] },
    handler: async (event, ctx) =>
      executor.create(
        { id: event.payload.id, name: event.payload.name, customFields: {} },
        event.user,
        ctx.db,
      ),
  });
});

const customFieldsFeature = createCustomFieldsFeature();

// Two users on the same tenant — both pass handler-level RBAC (which
// accepts both roles), so the only difference that should matter is the
// per-field fieldAccess gate.
const tenantAdmin = createTestUser({ id: 1, roles: ["TenantAdmin"] });
const tenantMember = createTestUser({ id: 2, roles: ["TenantMember"] });

const stack = setupTestStackForSuite(() => ({
  features: [customFieldsFeature, propertyFeature],
}));

beforeEach(async () => {
  await resetEventStore(stack);
  await resetTestTables(stack.db, ["read_t15b_properties", "read_custom_field_definitions"]);
});

async function defineField(fieldKey: string, serializedField: Record<string, unknown>) {
  return stack.http.writeOk(
    "custom-fields:write:define-tenant-field",
    {
      entityName: "property",
      fieldKey,
      serializedField,
      required: false,
      searchable: false,
      displayOrder: 0,
    },
    tenantAdmin,
  );
}

const SET = "custom-fields:write:set-custom-field";
const CLEAR = "custom-fields:write:clear-custom-field";
const adminOnly = { write: ["TenantAdmin"] };

const createProperty = (id: string, name: string) =>
  stack.http.writeOk("property-t15b:write:property:create", { id, name }, tenantAdmin);

const target = (entityId: string, fieldKey: string) => ({
  entityName: "property",
  entityId,
  fieldKey,
});

describe("T1.5b: per-field fieldAccess.write rejects users without required roles", () => {
  test("set: TenantMember cannot set a field guarded by fieldAccess.write=['TenantAdmin']", async () => {
    const propertyId = "11111111-1111-4000-8000-000000000001";
    await defineField("adminOnly", { type: "text", fieldAccess: adminOnly });
    await createProperty(propertyId, "BookStore");

    const payload = { ...target(propertyId, "adminOnly"), value: "X-42" };
    const err = await stack.http.writeErr(SET, payload, tenantMember);

    expect(err.code).toBe("unprocessable");
    expect(err.details).toMatchObject({
      reason: "field_access_denied",
      fieldKey: "adminOnly",
      requiredRoles: ["TenantAdmin"],
    });
  });

  test("clear: same gate applies to clear-custom-field", async () => {
    const propertyId = "33333333-3333-4000-8000-000000000003";
    await defineField("adminOnly", { type: "boolean", fieldAccess: adminOnly });
    await createProperty(propertyId, "ClearGated");
    const field = target(propertyId, "adminOnly");
    await stack.http.writeOk(SET, { ...field, value: true }, tenantAdmin);

    const err = await stack.http.writeErr(CLEAR, field, tenantMember);

    expect(err.details).toMatchObject({ reason: "field_access_denied", fieldKey: "adminOnly" });
  });

  test.each<[string, string, string, string, Record<string, unknown>, typeof tenantAdmin, string]>([
    [
      "set: TenantAdmin passes the same fieldAccess gate",
      "22222222-2222-4000-8000-000000000002",
      "AdminAllowed",
      "adminOnly",
      { type: "text", fieldAccess: adminOnly },
      tenantAdmin,
      "X-42",
    ],
    [
      "no-op: fields without fieldAccess.write let TenantMember through (back-compat)",
      "44444444-4444-4000-8000-000000000004",
      "OpenAccess",
      "openField",
      { type: "text" },
      tenantMember,
      "anyone-can-write-this",
    ],
    [
      "any role in the list grants access — intersection, not subset",
      "55555555-5555-4000-8000-000000000005",
      "BothAllowed",
      "adminOrMember",
      { type: "text", fieldAccess: { write: ["TenantAdmin", "TenantMember"] } },
      tenantMember,
      "ok-from-member",
    ],
  ])("%s", async (_title, propertyId, name, fieldKey, serializedField, user, value) => {
    await defineField(fieldKey, serializedField);
    await createProperty(propertyId, name);

    const res = await stack.http.writeOk(SET, { ...target(propertyId, fieldKey), value }, user);

    expect(res).toMatchObject({ entityName: "property", entityId: propertyId });
  });

  test("missing fieldDefinition surfaces as not_found (different from access_denied)", async () => {
    const propertyId = "66666666-6666-4000-8000-000000000006";
    await createProperty(propertyId, "NoSuchField");

    const payload = { ...target(propertyId, "neverDefined"), value: "doesnt-matter" };
    const err = await stack.http.writeErr(SET, payload, tenantAdmin);

    expect(err.code).toBe("not_found");
  });
});

// A corrupt serialized_field (DB corruption / partial write) must not silently drop the
// per-field write gate: the access check fails closed with a distinct reason.
describe("fail-closed on corrupt serialized_field", () => {
  async function corruptStoredDefinition(fieldKey: string) {
    await asRawClient(stack.db).unsafe(
      `UPDATE read_custom_field_definitions SET serialized_field = '{not valid json' WHERE field_key = $1`,
      [fieldKey],
    );
  }

  async function expectCorrupt(command: string, payload: Record<string, unknown>) {
    const err = await stack.http.writeErr(command, payload, tenantAdmin);

    expect(err.code).toBe("unprocessable");
    expect(err.details).toMatchObject({
      reason: "field_definition_corrupt",
      fieldKey: payload["fieldKey"],
    });
  }

  test("set: corrupt definition row → unprocessable field_definition_corrupt (not silent allow)", async () => {
    const propertyId = "77777777-7777-4000-8000-000000000007";
    await defineField("corruptField", { type: "text", fieldAccess: adminOnly });
    await corruptStoredDefinition("corruptField");
    await createProperty(propertyId, "Corrupt");

    await expectCorrupt(SET, { ...target(propertyId, "corruptField"), value: "X-42" });
  });

  test("clear: corrupt definition row → unprocessable field_definition_corrupt", async () => {
    const propertyId = "88888888-8888-4000-8000-000000000008";
    await defineField("corruptField", { type: "boolean" });
    await corruptStoredDefinition("corruptField");
    await createProperty(propertyId, "Corrupt2");

    await expectCorrupt(CLEAR, target(propertyId, "corruptField"));
  });

  test("set: legacy `sensitive`-key definition → unprocessable field_definition_corrupt, not a 500", async () => {
    const propertyId = "99999999-9999-4000-8000-000000000009";
    await defineField("legacyPii", { type: "text" });
    await asRawClient(stack.db).unsafe(
      `UPDATE read_custom_field_definitions SET serialized_field = '{"type":"text","sensitive":true}' WHERE field_key = 'legacyPii'`,
    );
    await createProperty(propertyId, "LegacySensitive");

    await expectCorrupt(SET, { ...target(propertyId, "legacyPii"), value: "X-42" });
  });
});
