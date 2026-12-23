// escapeHatch on entity convention handlers. A
// SystemAdmin operator reads/writes a row that lives in a different tenant
// than their own session. That needs two things: (1) an unfiltered db
// instead of the caller's tenant-scoped one (so the row is even visible),
// and (2) the event-store stream (addressed via the executor's streamTenantId,
// the acting user stays the operator) and the entity's tenant-based
// write-ownership rule, which is evaluated for the row's tenant.
//
// Two stacks on the SAME Postgres database: "none" (no cross-tenant
// option) and "escapeHatch" (`escapeHatch: { reason }`) — a clean A/B on the
// one option, no handler-name collisions to work around.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineEntityListHandler,
  defineEntityRestoreHandler,
  defineEntityUpdateHandler,
  defineFeature,
  from,
} from "../index.ts";
import { SYSTEM_TENANT_ID } from "../types/identifiers.ts";

// "Admin" passes unconditionally (any tenant may create its own rows).
// "SystemAdmin" is tenant-scoped — the explicit cross-tenant grant must satisfy
// this entity-level rule for a foreign row.
const thingEntity = createEntity({
  name: "thing",
  table: "ctwrite_things",
  fields: {
    label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
  softDelete: true,
  access: { write: { Admin: "all", SystemAdmin: from("user:tenantId", "tenantId") } },
});
const thingTable = buildEntityTable(thingEntity);

// systemStream entity: its stream lives on SYSTEM_TENANT_ID, so the acting
// tenant must NOT be rewritten to a row tenant.
const globalThingEntity = createEntity({
  name: "globalthing",
  table: "ctwrite_global_things",
  tenancy: "global",
  systemStream: true,
  fields: {
    label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
  access: { write: { Admin: "all", SystemAdmin: "all" } },
});

const ESCAPE_HATCH_REASON = "fw#2915 integration test — operator cross-tenant scan";

type CrossTenantMode = "none" | "escapeHatch";

function buildFeature(mode: CrossTenantMode) {
  const crossTenant =
    mode === "escapeHatch" ? { escapeHatch: { reason: ESCAPE_HATCH_REASON } } : {};
  // create always writes into the acting tenant, so it never carries the cross-tenant option
  const creating = { access: { roles: ["Admin", "SystemAdmin"] } };
  const operating = { access: { roles: ["SystemAdmin"] }, ...crossTenant };
  return defineFeature("ctwrite", (r) => {
    r.entity(thingEntity);
    r.writeHandler(defineEntityCreateHandler("thing", thingEntity, creating));
    r.writeHandler(defineEntityUpdateHandler("thing", thingEntity, operating));
    r.writeHandler(defineEntityDeleteHandler("thing", thingEntity, operating));
    r.writeHandler(defineEntityRestoreHandler("thing", thingEntity, operating));
    r.entity(globalThingEntity);
    r.writeHandler(defineEntityCreateHandler("globalthing", globalThingEntity, creating));
    r.writeHandler(defineEntityUpdateHandler("globalthing", globalThingEntity, operating));
    r.queryHandler(defineEntityListHandler("thing", thingEntity, operating));
  });
}

const dbName = `kumiko_test_ctwrite_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;

let noneStack: TestStack;
let escapeHatchStack: TestStack;

const escapeHatchAuditEvents: EscapeHatchUseEvent[] = [];

beforeAll(async () => {
  noneStack = await setupTestStack({ features: [buildFeature("none")], dbName });
  // Second connection to the SAME database: persistentDb:true means its cleanup() only closes
  // the pool; noneStack owns the DROP DATABASE and must clean up last.
  escapeHatchStack = await setupTestStack({
    features: [buildFeature("escapeHatch")],
    dbName,
    persistentDb: true,
    extraContext: {
      _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
        escapeHatchAuditEvents.push(event);
      },
    },
  });
});

afterAll(async () => {
  await escapeHatchStack.cleanup();
  await noneStack.cleanup();
});

async function storedEvent(aggregateId: string, verb: string) {
  const rows = await selectMany<{ type: string; tenantId: string; createdBy: string }>(
    noneStack.db,
    eventsTable,
    { aggregateId },
  );
  return rows.find((r) => r.type.includes(verb));
}

const eventTenantId = async (aggregateId: string, verb: string) =>
  (await storedEvent(aggregateId, verb))?.tenantId;

const createThing = (label: string, user = TestUsers.otherTenant) =>
  noneStack.http.writeOk<{ id: string }>("ctwrite:write:thing:create", { label }, user);

const update = (id: string, label: string) => ({ id, version: 1, changes: { label } });

const crossTenantAudits = () =>
  escapeHatchAuditEvents.filter((e) => e.kind === "acknowledge-cross-tenant");

const operatorAudit = (handler: string) => ({
  handler,
  kind: "acknowledge-cross-tenant" as const,
  reason: ESCAPE_HATCH_REASON,
  tenantId: TestUsers.systemAdmin.tenantId,
  actor: TestUsers.systemAdmin.id,
});

describe("entity write/list handlers: none vs. escapeHatch", () => {
  test("escapeHatch: SystemAdmin updates a foreign row, reported as acknowledge-cross-tenant", async () => {
    escapeHatchAuditEvents.length = 0;
    const created = await createThing("foreign-escape-hatch");

    const updated = await escapeHatchStack.http.writeOk<{ id: string; data: { label: string } }>(
      "ctwrite:write:thing:update",
      update(created.id, "touched by operator via escapeHatch"),
      TestUsers.systemAdmin,
    );
    expect(updated.data.label).toBe("touched by operator via escapeHatch");

    const rows = await selectMany(noneStack.db, thingTable, { id: created.id });
    expect(rows[0]?.["tenantId"]).toBe(testTenantId(2));
    expect(await eventTenantId(created.id, "updated")).toBe(testTenantId(2));
    expect((await storedEvent(created.id, "updated"))?.createdBy).toBe(TestUsers.systemAdmin.id);

    expect(crossTenantAudits()).toEqual([
      {
        ...operatorAudit("ctwrite:write:thing:update"),
        target: { id: created.id, tenantId: testTenantId(2) },
      },
    ]);
  });

  test("escapeHatch: soft delete + restore of a foreign row land on the row's tenant stream", async () => {
    const { id } = await createThing("foreign-delete-restore");

    await escapeHatchStack.http.writeOk(
      "ctwrite:write:thing:delete",
      { id },
      TestUsers.systemAdmin,
    );
    expect(await eventTenantId(id, "deleted")).toBe(testTenantId(2));

    await escapeHatchStack.http.writeOk(
      "ctwrite:write:thing:restore",
      { id },
      TestUsers.systemAdmin,
    );
    expect(await eventTenantId(id, "restored")).toBe(testTenantId(2));
  });

  test("systemStream entity: the stream stays on the system tenant", async () => {
    const { id } = await noneStack.http.writeOk<{ id: string }>(
      "ctwrite:write:globalthing:create",
      { label: "global" },
      TestUsers.admin,
    );
    await escapeHatchStack.http.writeOk(
      "ctwrite:write:globalthing:update",
      update(id, "global touched"),
      TestUsers.systemAdmin,
    );
    expect(await eventTenantId(id, "updated")).toBe(SYSTEM_TENANT_ID);
  });

  test("escapeHatch list: sees rows from every tenant, reported as acknowledge-cross-tenant", async () => {
    escapeHatchAuditEvents.length = 0;
    await createThing("own-tenant-row", TestUsers.admin);
    await createThing("other-tenant-row");

    const list = await escapeHatchStack.http.queryOk<{ rows: ReadonlyArray<{ tenantId: string }> }>(
      "ctwrite:query:thing:list",
      {},
      TestUsers.systemAdmin,
    );
    const tenantIds = new Set(list.rows.map((r) => r.tenantId));
    expect(tenantIds.has(testTenantId(1))).toBe(true);
    expect(tenantIds.has(testTenantId(2))).toBe(true);
    expect(crossTenantAudits()).toEqual([operatorAudit("ctwrite:query:thing:list")]);
  });

  test("none: list returns only the caller's own tenant rows", async () => {
    const created = await createThing("none-mode-own-tenant", TestUsers.admin);

    const list = await noneStack.http.queryOk<{
      rows: ReadonlyArray<{ id: string; tenantId: string }>;
    }>("ctwrite:query:thing:list", {}, TestUsers.systemAdmin);
    expect(list.rows.some((r) => r.id === created.id)).toBe(true);
    expect(list.rows.every((r) => r.tenantId === testTenantId(1))).toBe(true);
  });

  test("normal (no escapeHatch) handler cannot reach a row in another tenant", async () => {
    const { id } = await createThing("foreign-untouched");

    const err = await noneStack.http.writeErr(
      "ctwrite:write:thing:update",
      update(id, "nope"),
      TestUsers.systemAdmin,
    );
    expect(err.code).toBe("not_found");

    const rows = await selectMany(noneStack.db, thingTable, { id });
    expect(rows[0]?.["label"]).toBe("foreign-untouched");
  });

  test("escapeHatch still gates on access — a role without SystemAdmin is denied", async () => {
    const { id } = await createThing("foreign-denied-escape-hatch");
    const err = await escapeHatchStack.http.writeErr(
      "ctwrite:write:thing:update",
      update(id, "nope"),
      TestUsers.admin,
    );
    expect(err.code).toBe("access_denied");
  });
});
