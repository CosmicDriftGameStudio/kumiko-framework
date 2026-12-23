// Audit cross-feature integration for custom-fields.
//
// Verifies that all custom-field write-actions (define-tenant-field,
// set-custom-field, clear-custom-field, delete-tenant-field) emit events
// that are visible via the `audit:query:list` handler — without any extra
// wiring between the bundles.
//
// The promise: customField writes go through the event-store like any
// other entity write, so the audit-bundle (which queries the events table
// directly) picks them up automatically. This suite is the evidence that
// the promise holds end-to-end.

import { beforeEach, describe, expect, test } from "bun:test";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createEntityExecutor,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { AuditQueries } from "../../audit/web/constants.ts";
import { createCustomFieldsFeature } from "../feature.ts";
import { customFieldsField, wireCustomFieldsFor } from "../wire-for-entity.ts";

const propertyEntity = createEntity({
  name: "property",
  table: "read_t15a_properties",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    customFields: customFieldsField(),
  },
});
const propertyTable = buildEntityTable(propertyEntity);

const propertyFeature = defineFeature("property-t15a", (r) => {
  r.entity(propertyEntity);
  r.requires({ features: ["custom-fields"] });
  wireCustomFieldsFor(r, "property", propertyTable);

  const { executor } = createEntityExecutor(propertyEntity);
  r.writeHandler({
    name: "property:create",
    schema: z.object({ id: z.string(), name: z.string() }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) =>
      executor.create(
        { id: event.payload.id, name: event.payload.name, customFields: {} },
        event.user,
        ctx.db,
      ),
  });
});

const customFieldsFeature = createCustomFieldsFeature();

// Tenant-admin role for custom-fields handlers + audit. Audit's listQuery
// allows `Admin` and `SystemAdmin`; we add `TenantAdmin` to a single user
// because rotating user-identities mid-test would split the audit trail.
const adminWithAudit = createTestUser({ roles: ["TenantAdmin", "Admin"] });

// Distinct-tenant user for the isolation test — same tenant as `adminWithAudit`
// would defeat the purpose. `TestUsers.otherTenant` is `testTenantId(2)`,
// `adminWithAudit` defaults to `testTenantId(1)` via `TestUsers.admin`.
const otherTenantAdmin = TestUsers.otherTenant;

const stack = setupTestStackForSuite(() => ({
  features: [customFieldsFeature, propertyFeature, ...identityFeatures(), createAuditFeature()],
}));

beforeEach(async () => {
  await resetEventStore(stack);
  await resetTestTables(stack.db, ["read_t15a_properties", "read_custom_field_definitions"]);
});

type AuditRow = {
  id: string;
  aggregateId: string;
  aggregateType: string;
  type: string;
  createdBy: string;
  payload: Record<string, unknown>;
};
type AuditResponse = { rows: AuditRow[]; nextBefore: string | null };

async function listAudit(aggregateType: string, user = adminWithAudit) {
  return stack.http.queryOk<AuditResponse>(AuditQueries.list, { aggregateType }, user);
}

async function auditRowOfType(aggregateType: string, type: string): Promise<AuditRow | undefined> {
  const res = await listAudit(aggregateType);
  return res.rows.find((r) => r.type === type);
}

async function defineField(fieldKey: string, type = "text", user = adminWithAudit) {
  await stack.http.writeOk(
    "custom-fields:write:define-tenant-field",
    {
      entityName: "property",
      fieldKey,
      serializedField: { type },
      required: false,
      searchable: false,
      displayOrder: 0,
    },
    user,
  );
}

async function createPropertyWithValue(
  id: string,
  name: string,
  fieldKey: string,
  value: string | boolean,
) {
  await stack.http.writeOk("property-t15a:write:property:create", { id, name }, adminWithAudit);
  await stack.http.writeOk(
    "custom-fields:write:set-custom-field",
    { entityName: "property", entityId: id, fieldKey, value },
    adminWithAudit,
  );
}

describe("T1.5a: custom-fields events are visible in the audit log", () => {
  test("define-tenant-field emits an event the audit query returns", async () => {
    await defineField("internalNumber");

    // The fieldDefinition is created via r.crud, so the event-type
    // follows the entity-CRUD convention `<entity>.created` (with a dot),
    // not the feature-emit-via-defineEvent convention used by set/cleared
    // (`custom-fields:event:<short>`).
    const created = await auditRowOfType("field-definition", "field-definition.created");
    expect(created).toBeDefined();
    expect(created?.createdBy).toBe(String(adminWithAudit.id));
    expect(created?.payload["fieldKey"]).toBe("internalNumber");
  });

  test("set-custom-field emits a customField.set event on the host-aggregate stream", async () => {
    const propertyId = "11111111-1111-4000-8000-000000000001";
    await defineField("internalNumber");
    await createPropertyWithValue(propertyId, "Hofgarten 12", "internalNumber", "X-42");

    const setEvent = await auditRowOfType("property", "custom-fields:event:custom-field-set");
    expect(setEvent).toBeDefined();
    expect(setEvent?.aggregateId).toBe(propertyId);
    expect(setEvent?.payload["fieldKey"]).toBe("internalNumber");
    expect(setEvent?.payload["value"]).toBe("X-42");
    expect(setEvent?.createdBy).toBe(String(adminWithAudit.id));
  });

  test("clear-custom-field emits a customField.cleared event with the fieldKey", async () => {
    const propertyId = "22222222-2222-4000-8000-000000000002";
    await defineField("vipFlag", "boolean");
    await createPropertyWithValue(propertyId, "BookStore", "vipFlag", true);
    await stack.http.writeOk(
      "custom-fields:write:clear-custom-field",
      { entityName: "property", entityId: propertyId, fieldKey: "vipFlag" },
      adminWithAudit,
    );

    const cleared = await auditRowOfType("property", "custom-fields:event:custom-field-cleared");
    expect(cleared).toBeDefined();
    expect(cleared?.aggregateId).toBe(propertyId);
    expect(cleared?.payload["fieldKey"]).toBe("vipFlag");
  });

  test("delete-tenant-field emits a fieldDefinition.deleted event", async () => {
    await defineField("ephemeral");
    await stack.http.writeOk(
      "custom-fields:write:delete-tenant-field",
      { entityName: "property", fieldKey: "ephemeral" },
      adminWithAudit,
    );

    const deleted = await auditRowOfType(
      "field-definition",
      "custom-fields:event:field-definition-deleted",
    );
    expect(deleted).toBeDefined();
    expect(deleted?.payload["fieldKey"]).toBe("ephemeral");
    expect(deleted?.payload["entityName"]).toBe("property");
  });

  test("tenant isolation: audit list never returns custom-field events from other tenants", async () => {
    expect(adminWithAudit.tenantId).not.toBe(otherTenantAdmin.tenantId);
    await defineField("leakyField");

    // Tenant-2 defines its OWN field: without it a blind query returning zero rows would pass
    // as "isolated". Its user also lists field definitions, else payloads would be hidden.
    const otherTenantDefiner = createTestUser({
      id: 11,
      roles: ["TenantAdmin", "Admin"],
      tenantId: otherTenantAdmin.tenantId,
    });
    await defineField("ownField", "text", otherTenantDefiner);

    const res = await listAudit("field-definition", otherTenantDefiner);
    expect(res.rows.every((r) => r.payload !== null)).toBe(true);
    const own = res.rows.find((r) => r.payload["fieldKey"] === "ownField");
    expect(own).toBeDefined();
    const leak = res.rows.find((r) => r.payload["fieldKey"] === "leakyField");
    expect(leak).toBeUndefined();
  });
});
