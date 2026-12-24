// Custom-field values on the host row: set, clear, read, search, isolation and rebuild.

import { describe, expect, test } from "bun:test";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { reindexEntity } from "@cosmicdrift/kumiko-framework/search";
import { colleagueOf, updateRows, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { fieldDefinitionTable } from "../executor.ts";
import { customFieldsSuite, fieldOf } from "./custom-fields-stage.ts";

const { stack, as, storedProperty, setEvents } = customFieldsSuite();

describe("values on the host row", () => {
  test("set values of every scalar type land flat in the list, a cleared one is gone", async () => {
    const admin = as();
    await admin.define("vendor");
    await admin.define("tier", { type: "number" });
    await admin.define("vip", { type: "boolean" });
    const id = await admin.create();
    await admin.setValue(id, "vendor", "Hetzner");
    await admin.setValue(id, "tier", 42);
    await admin.setValue(id, "vip", true);
    expect(await admin.row(id)).toMatchObject({ vendor: "Hetzner", tier: 42, vip: true });

    await admin.clearValue(id, "vip");
    const row = await admin.row(id);
    expect(row).toMatchObject({ vendor: "Hetzner", tier: 42 });
    expect(row?.["vip"]).toBeUndefined();
  });

  test("a row without values is still listed", async () => {
    const admin = as();
    const id = await admin.create("NoCustomFields");
    expect(await admin.row(id)).toMatchObject({ name: "NoCustomFields", customFields: {} });
  });

  test("of two sets on one field the last wins, and the log keeps both values", async () => {
    const admin = as();
    await admin.define("status");
    const id = await admin.create();
    await admin.setValue(id, "status", "draft");
    await admin.setValue(id, "status", "published");

    expect(await admin.row(id)).toMatchObject({ status: "published" });
    expect(await setEvents(id)).toEqual([
      { fieldKey: "status", value: "draft" },
      { fieldKey: "status", value: "published" },
    ]);
  });

  test("a tenant sets a value for a definition of the system tenant", async () => {
    const admin = as();
    const systemField = { entityName: "property", fieldKey: "systemVendor" };
    const serializedField = { type: "text" };
    await as(userOfNewTenant(["SystemAdmin"])).write("define-system-field", {
      ...systemField,
      serializedField,
    });
    const id = await admin.create();
    await admin.setValue(id, "systemVendor", "acme");
    expect(await admin.row(id)).toMatchObject({ systemVendor: "acme" });
  });

  test("deleting a definition strips its values and refuses new ones", async () => {
    const admin = as();
    await admin.define("ephemeral");
    const id = await admin.create("WillLoseField");
    await admin.setValue(id, "ephemeral", "doomed");
    expect(await admin.row(id)).toMatchObject({ ephemeral: "doomed" });

    await admin.deleteField("ephemeral");
    const row = await admin.row(id);
    expect(row?.["ephemeral"]).toBeUndefined();
    expect(row?.["name"]).toBe("WillLoseField");
    expect((await storedProperty(id))?.customFields).toEqual({});
    const late = { ...fieldOf(id, "ephemeral"), value: "x" };
    expect((await admin.refusal("set-custom-field", late)).code).toBe("not_found");
  });
});

describe("a tenant reaches only its own rows", () => {
  /** Two tenants that each define a field of the same key and own a row with a value. */
  async function twoTenantsWithPriority() {
    const [mine, other] = [as(), as()];
    for (const admin of [mine, other]) await admin.define("priority");
    const myRow = await mine.create("A-Prop");
    const otherRow = await other.create("B-Prop");
    await mine.setValue(myRow, "priority", "A-value");
    await other.setValue(otherRow, "priority", "B-value");
    expect(await mine.row(myRow)).toMatchObject({ priority: "A-value" });
    expect(await other.row(otherRow)).toMatchObject({ priority: "B-value" });
    return { mine, myRow, other, otherRow };
  }

  test("deleting a definition keeps the values of a tenant with the same key", async () => {
    const { mine, myRow, other, otherRow } = await twoTenantsWithPriority();
    await mine.deleteField("priority");
    expect((await mine.row(myRow))?.["priority"]).toBeUndefined();
    expect(await other.row(otherRow)).toMatchObject({ priority: "B-value" });
  });

  test("the known id of a foreign row allows neither set nor clear, the own row does", async () => {
    const { mine, myRow, other, otherRow } = await twoTenantsWithPriority();
    const foreign = fieldOf(otherRow, "priority");
    const set = await mine.refusal("set-custom-field", { ...foreign, value: "HACKED" });
    expect(set.code).toBe("not_found");
    expect(await other.row(otherRow)).toMatchObject({ priority: "B-value" });
    expect((await mine.refusal("clear-custom-field", foreign)).code).toBe("not_found");
    expect(await other.row(otherRow)).toMatchObject({ priority: "B-value" });

    await mine.setValue(myRow, "priority", "A-updated");
    expect(await mine.row(myRow)).toMatchObject({ priority: "A-updated" });
    expect(await other.row(otherRow)).toMatchObject({ priority: "B-value" });
  });
});

describe("one values projection for every wired host", () => {
  test("the custom-fields feature owns it", () => {
    const { registry } = stack;
    const hostValues = "custom-fields:projection:host-values";
    const names = [...registry.getAllMultiStreamProjections().keys()];
    expect(names.filter((name) => name.includes("custom-fields"))).toEqual([hostValues]);
    expect(registry.getMultiStreamProjectionFeature(hostValues)).toBe("custom-fields");
    // Undefined, not a fallback string: server.ts only spreads a defined value.
    expect(registry.getMultiStreamProjectionFeature("missing:projection:nope")).toBeUndefined();
  });

  test("a value and a deleted definition touch only the host they name", async () => {
    const admin = as();
    await admin.define("priority");
    await admin.define("priority", { type: "text" }, { entityName: "unit" });
    const property = await admin.create("Prop");
    const unit = await admin.create("Unit", "unit");
    await admin.setValue(property, "priority", "high");
    await admin.setValue(unit, "priority", "low", "unit");
    expect(await admin.row(property)).toMatchObject({ priority: "high" });
    expect(await admin.row(unit, "unit")).toMatchObject({ priority: "low" });

    await admin.deleteField("priority");
    expect((await admin.row(property))?.["priority"]).toBeUndefined();
    expect(await admin.row(unit, "unit")).toMatchObject({ priority: "low" });
  });
});

describe("value validation", () => {
  const embeddedCity = { type: "embedded", schema: { city: { type: "text", required: true } } };
  const money = { type: "money", currency: "EUR" };

  // `default` is stripped from the value schema, and a matching value must still pass.
  test.each<[string, Record<string, unknown>, unknown[], unknown]>([
    ["number", { type: "number" }, ["not-a-number"], 42],
    ["boolean", { type: "boolean" }, ["yes"], true],
    ["number with a default", { type: "number", default: 0 }, ["not-a-number"], 7],
    [
      "embedded",
      embeddedCity,
      ["not-an-object", { city: "Bonn", undeclared: { nested: "x" } }],
      { city: "Bonn" },
    ],
    [
      "money, only integer minor units in the field's currency",
      money,
      [
        { amount: 12.5, currency: "EUR" },
        { amount: 2 ** 60, currency: "EUR" },
        { amount: 1250, currency: "GBP" },
      ],
      { amount: 1250, currency: "EUR" },
    ],
  ])("%s: a wrong value leaves no event, a matching one lands", async (_, field, wrong, right) => {
    const admin = as();
    await admin.define("checked", field);
    const id = await admin.create();
    for (const value of wrong) {
      const payload = { ...fieldOf(id, "checked"), value };
      expect(await admin.refusal("set-custom-field", payload)).toMatchObject({
        httpStatus: 422,
        code: "unprocessable",
        details: {
          reason: "custom_field_value_invalid",
          fieldKey: "checked",
          fieldType: field["type"],
        },
      });
    }
    expect(await setEvents(id)).toEqual([]);
    expect((await storedProperty(id))?.customFields).toEqual({});

    await admin.setValue(id, "checked", right);
    expect((await storedProperty(id))?.customFields).toEqual({ checked: right });
  });

  test("text ignores required, maxLength and format", async () => {
    const admin = as();
    await admin.define("note", { type: "text", required: true, maxLength: 5, format: "email" });
    const id = await admin.create();
    await admin.setValue(id, "note", "");
    expect((await storedProperty(id))?.customFields).toEqual({ note: "" });
    await admin.setValue(id, "note", "not-an-email-and-way-too-long");
    const { customFields } = (await storedProperty(id)) ?? {};
    expect(customFields).toEqual({ note: "not-an-email-and-way-too-long" });
  });

  // It would bind as jsonb NULL, and a default must not be applied silently either:
  // clear-custom-field is the way to remove a value.
  test.each([
    ["a plain field", { type: "text" }],
    ["a field with a default", { type: "number", default: 0 }],
  ])("%s refuses a set without a value", async (_, field) => {
    const admin = as();
    await admin.define("rank", field);
    const id = await admin.create();
    expect(await admin.refusal("set-custom-field", fieldOf(id, "rank"))).toMatchObject({
      httpStatus: 400,
      code: "validation_error",
      details: { fields: [{ path: "value" }] },
    });
    expect(await setEvents(id)).toEqual([]);
  });
});

describe("fieldAccess.write", () => {
  const adminOnly = { type: "text", fieldAccess: { write: ["TenantAdmin"] } };
  const adminOrMember = { type: "text", fieldAccess: { write: ["TenantAdmin", "TenantMember"] } };

  async function adminAndMember(serializedField: Record<string, unknown>) {
    const admin = as();
    await admin.define("gated", serializedField);
    const field = fieldOf(await admin.create(), "gated");
    return { admin, member: as(colleagueOf(admin.user, ["TenantMember"])), field };
  }

  test("a member can neither set nor clear a field of the admin, the admin can", async () => {
    const { admin, member, field } = await adminAndMember(adminOnly);
    const denied = {
      httpStatus: 422,
      code: "unprocessable",
      details: {
        reason: "field_access_denied",
        fieldKey: "gated",
        requiredRoles: ["TenantAdmin"],
      },
    };
    const value = { ...field, value: "X-42" };
    expect(await member.refusal("set-custom-field", value)).toMatchObject(denied);
    const { entityName, entityId } = field;
    const set = await admin.write("set-custom-field", value);
    expect(set).toMatchObject({ entityName, entityId });
    expect(await member.refusal("clear-custom-field", field)).toMatchObject(denied);
  });

  test.each([
    ["without fieldAccess", { type: "text" }],
    ["that lists the member's role among others", adminOrMember],
  ])("a member sets a field %s", async (_, serializedField) => {
    const { member, field } = await adminAndMember(serializedField);
    const { entityName, entityId } = field;
    const set = await member.write("set-custom-field", { ...field, value: "from-member" });
    expect(set).toMatchObject({ entityName, entityId });
  });

  test("a field nobody defined is not_found, not denied", async () => {
    const admin = as();
    const payload = { ...fieldOf(await admin.create(), "neverDefined"), value: "x" };
    expect((await admin.refusal("set-custom-field", payload)).code).toBe("not_found");
  });

  // Fail closed: an unreadable definition must not silently drop the gate or answer with a 500.
  test.each([
    ["unparsable JSON", "{not valid json"],
    ["the former `sensitive` key", '{"type":"text","sensitive":true}'],
  ])("a stored definition with %s refuses set and clear", async (_, serializedField) => {
    const { admin, field } = await adminAndMember(adminOnly);
    const stored = { tenantId: admin.user.tenantId, fieldKey: "gated" };
    const changed = await updateRows(stack.db, fieldDefinitionTable, { serializedField }, stored, {
      projectionOnly: "corrupt definition row",
    });
    expect(changed).toHaveLength(1);

    const corrupt = {
      code: "unprocessable",
      details: { reason: "field_definition_corrupt", fieldKey: "gated" },
    };
    const value = { ...field, value: "X-42" };
    expect(await admin.refusal("set-custom-field", value)).toMatchObject(corrupt);
    expect(await admin.refusal("clear-custom-field", field)).toMatchObject(corrupt);
  });
});

describe("reading and searching", () => {
  test("a field outside fieldAccess.read is hidden from the list", async () => {
    const admin = as();
    await admin.define("color");
    await admin.define("internal", { type: "text", fieldAccess: { read: ["TenantAdmin"] } });
    await admin.define("publicTag", { type: "text", fieldAccess: { read: ["anonymous"] } });
    const id = await admin.create();
    await admin.setValue(id, "color", "blue");
    await admin.setValue(id, "internal", "secret");
    await admin.setValue(id, "publicTag", "open");

    const seen = await as(colleagueOf(admin.user, ["Viewer"])).row(id);
    expect(seen).toMatchObject({ color: "blue", publicTag: "open" });
    expect(seen?.["internal"]).toBeUndefined();
    expect(seen?.["customFields"]).toEqual({ color: "blue", publicTag: "open" });
    expect(await admin.row(id)).toMatchObject({ color: "blue", internal: "secret" });
  });

  test("the base column wins over a custom field of the same key", async () => {
    const admin = as();
    await admin.define("name");
    const id = await admin.create("Hofgarten");
    await admin.setValue(id, "name", "shadow");
    expect(await admin.row(id)).toMatchObject({ name: "Hofgarten" });
    expect((await storedProperty(id))?.customFields).toEqual({ name: "shadow" });
  });

  test("only searchable fields without a read restriction are indexed", async () => {
    const admin = as();
    const { tenantId } = admin.user;
    const restricted = { type: "text", fieldAccess: { read: ["TenantAdmin"] } };
    await admin.define("color", { type: "text" }, { searchable: true });
    await admin.define("internalCode");
    await admin.define("secretTag", restricted, { searchable: true });
    const id = await admin.create();
    await admin.setValue(id, "color", "blue-zebra");
    await admin.setValue(id, "internalCode", "code-quokka");
    await admin.setValue(id, "secretTag", "tag-ocelot");
    await storedProperty(id);
    await reindexEntity(stack.db, stack.registry, stack.search, "property", tenantId);

    const idsFor = async (term: string) => {
      const hits = await stack.search.search(tenantId, term, { filterType: "property" });
      return hits.map((hit) => String(hit.entityId));
    };
    expect(await idsFor("zebra")).toEqual([id]);
    expect(await idsFor("quokka")).toEqual([]);
    expect(await idsFor("ocelot")).toEqual([]);
  });
});

test("a rebuild of the host replays set, clear and deleted definitions", async () => {
  const admin = as();
  for (const fieldKey of ["color", "cleared", "doomed"]) await admin.define(fieldKey);
  const id = await admin.create("RebuildOfficial");
  await admin.setValue(id, "color", "blue");
  await admin.setValue(id, "cleared", "on");
  await admin.setValue(id, "doomed", "bye");
  await admin.clearValue(id, "cleared");
  await admin.deleteField("doomed");
  const expected = { name: "RebuildOfficial", color: "blue", customFields: { color: "blue" } };
  expect(await admin.row(id)).toMatchObject(expected);
  expect((await storedProperty(id))?.customFields).toEqual({ color: "blue" });

  const { db, registry } = stack;
  const rebuilt = await rebuildProjection("estate:projection:property-entity", { db, registry });
  expect(rebuilt.eventsProcessed).toBeGreaterThan(0);

  expect(await admin.row(id)).toMatchObject(expected);
  expect((await storedProperty(id))?.customFields).toEqual({ color: "blue" });
});
