// TenantDb.upsert against Postgres: a conflict only ever updates a row of the own tenant.

import { describe, expect, test } from "bun:test";
import type { TenantDbUpsertOptions } from "@cosmicdrift/kumiko-types/tenant-db-types";
import { TestUsers } from "../../seeding/seed-users.ts";
import { markExecutorManagedTable } from "../executor-managed-tables.ts";
import { constraintOf, isUniqueViolation } from "../pg-error.ts";
import { createTenantDb } from "../tenant-db.ts";
import { dbStage, labelsIn, labelTable, TENANT_LAYERS, tenantDbOf } from "./db-stage.ts";

const { admin, otherTenant } = TestUsers;
const columns = [
  { name: "code", pgType: "text", notNull: true },
  { name: "token", pgType: "text", notNull: true },
  { name: "hits", pgType: "integer", notNull: true, defaultSql: "0" },
] as const;
const slots = labelTable("store_upsert_slots_it", {
  columns,
  indexes: [
    { name: "store_upsert_slots_it_tenant_code", columns: ["tenant_id", "code"], unique: true },
    { name: "store_upsert_slots_it_token", columns: ["token"], unique: true },
  ],
});
const managedSlots = labelTable("store_upsert_managed_it", {
  columns,
  indexes: [{ name: "store_upsert_managed_it_tc", columns: ["tenant_id", "code"], unique: true }],
});
markExecutorManagedTable(managedSlots);

const byCode = { conflictTarget: ["tenantId", "code"] } as const;
const countHit = { ...byCode, increment: { hits: 1 } };
const slot = (label: string, token = "tok-a") => ({ code: "c1", token, label });

describe.each(TENANT_LAYERS)("$layer", ({ applicationRole }) => {
  const stage = dbStage({ applicationRole, tables: [slots] });
  const ownDb = () => tenantDbOf(stage.db, admin);
  const foreignDb = () => tenantDbOf(stage.db, otherTenant);

  test("a conflict updates the own row and keeps its primary key", async () => {
    const first = await ownDb().upsert<{ id: string }>(slots, slot("first"), byCode);
    const again = { id: crypto.randomUUID(), ...slot("second") };

    expect(await ownDb().upsert(slots, again, byCode)).toMatchObject({
      ...slot("second"),
      id: first?.id,
    });
    expect(await labelsIn(ownDb(), slots)).toEqual(["second"]);
  });

  test("the same key of another tenant is a row of its own with its own counter", async () => {
    await ownDb().upsert(slots, slot("own"), countHit);
    await ownDb().upsert(slots, slot("own"), countHit);
    await foreignDb().upsert(slots, slot("foreign", "tok-b"), countHit);

    expect(await ownDb().selectMany(slots)).toMatchObject([{ ...slot("own"), hits: 2 }]);
    expect(await foreignDb().selectMany(slots)).toMatchObject([
      { ...slot("foreign", "tok-b"), hits: 1 },
    ]);
  });

  test("another tenant's unique token is a violation and leaves its row alone", async () => {
    await ownDb().upsert(slots, slot("own"), byCode);

    const hijack = foreignDb().upsert(slots, slot("hijack"), byCode);
    const failure = await hijack.catch((error: unknown) => error);

    expect(isUniqueViolation(failure)).toBe(true);
    expect(constraintOf(failure)).toBe("store_upsert_slots_it_token");
    expect(await labelsIn(ownDb(), slots)).toEqual(["own"]);
  });

  test("an explicit update sets only the listed columns", async () => {
    await ownDb().upsert(slots, slot("keep"), byCode);
    const update = { ...byCode, update: { label: "set" } };

    expect(await ownDb().upsert(slots, slot("ignored", "tok-new"), update)).toMatchObject(
      slot("set"),
    );
  });

  test("an increment starts at the delta and adds up", async () => {
    expect(await ownDb().upsert(slots, slot("x"), countHit)).toMatchObject({ hits: 1 });
    expect(await ownDb().upsert(slots, slot("x"), countHit)).toMatchObject({ hits: 2 });
  });

  test("parallel increments on one key add up exactly", async () => {
    const options = { ...countHit, update: { label: "par" } };
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => ownDb().upsert(slots, slot("x", `tok-${i}`), options)),
    );
    expect(await ownDb().selectMany(slots)).toMatchObject([{ label: "par", hits: 20 }]);
  });

  test.each<[string, TenantDbUpsertOptions, RegExp]>([
    ["a target without tenantId", { conflictTarget: ["token"] }, /must include "tenantId"/],
    [
      "a target without a unique index",
      { conflictTarget: ["tenantId", "label"] },
      /matches no declared unique index/,
    ],
    [
      "an update of tenantId",
      { ...byCode, update: { tenantId: otherTenant.tenantId } },
      /must not set "tenantId"/,
    ],
    [
      "a column both updated and incremented",
      { ...countHit, update: { hits: 5 } },
      /both in update and increment/,
    ],
    ["an incremented key", { ...byCode, increment: { code: 1 } }, /key column/],
    ["an incremented text", { ...byCode, increment: { label: 1 } }, /numeric column/],
    [
      "an infinite increment",
      { ...byCode, increment: { hits: Number.POSITIVE_INFINITY } },
      /finite number/,
    ],
    [
      "a fraction on an integer",
      { ...byCode, increment: { hits: 1.5 } },
      /integer for integer columns/,
    ],
  ])("refuses %s", async (_case, options, message) => {
    await expect(ownDb().upsert(slots, slot("x"), options)).rejects.toThrow(message);
    expect(await labelsIn(ownDb(), slots)).toEqual([]);
  });

  test("refuses an event-fed table and a handle whose writes are denied", async () => {
    await expect(ownDb().upsert(managedSlots, slot("x"), byCode)).rejects.toThrow(/fed by events/);

    const denied = createTenantDb({
      db: stage.db,
      tenantId: admin.tenantId,
      grants: { writesDeniedReason: "without an open transaction" },
    });
    await expect(denied.upsert(slots, slot("x"), byCode)).rejects.toThrow(
      /ctx\.db\.upsert: writes are not available/,
    );
    expect(await labelsIn(ownDb(), slots)).toEqual([]);
  });
});
