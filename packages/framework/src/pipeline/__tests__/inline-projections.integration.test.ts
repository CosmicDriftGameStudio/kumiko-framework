// r.projection applies run in the transaction that stores the event: for CRUD events, for domain
// events on the same stream, and for every executor write in a hook, job or multi-stream apply.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  createTestEnvelopeCipher,
  probeWriteHandler,
  runJob,
  storedEvents,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import * as z from "zod";
import { isPiiCiphertext } from "../../crypto/index.ts";
import { applyStreamVersionToEntityRow } from "../../db/apply-entity-event.ts";
import { integer, table as pgTable, text, uuid } from "../../db/dialect.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { insertOne, transaction, updateMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb, withExecutorManagedWrites } from "../../db/tenant-db.ts";
import {
  createEntity,
  createTextField,
  defineApply,
  defineFeature,
  HookPhases,
  type SessionUser,
} from "../../engine/index.ts";
import { createSystemUser } from "../../engine/system-user.ts";
import { loadAggregate } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { pipelineStage, plainText } from "./pipeline-stage.ts";

const { admin, otherTenant, systemAdmin } = TestUsers;
const systemUser = createSystemUser(admin.tenantId);
const access = { roles: ["Admin"] };
const EXPLODING_LABEL = "projection-explodes";
const BILLED = "inline:event:billed";

const shipmentEntity = createEntity({
  name: "shipment",
  table: "read_inline_shipments",
  fields: { cargo: plainText, status: plainText },
});
const orderEntity = createEntity({
  name: "order",
  table: "read_inline_orders",
  fields: { title: plainText },
});
const memoEntity = createEntity({
  name: "memo",
  table: "read_inline_memos",
  fields: { title: plainText },
});
const auditEntity = createEntity({
  name: "audit",
  table: "read_inline_audits",
  fields: { label: plainText },
});
const vaultEntity = createEntity({
  name: "vault",
  table: "read_inline_vaults",
  fields: {
    label: plainText,
    secret: createTextField({
      personal: false,
      reason: "test_fixture",
      sensitive: true,
      encrypted: true,
    }),
    owner: createTextField({ required: true, maxLength: 100, personal: "self", find: "none" }),
  },
});
const systemItemEntity = createEntity({
  name: "system-item",
  table: "read_inline_system_items",
  fields: { label: plainText },
});
const shipmentTable = buildEntityTable(shipmentEntity);
const vaultTable = buildEntityTable(vaultEntity);

const billingTable = pgTable("read_inline_billing", {
  shipmentId: uuid("shipment_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  cargo: text("cargo").notNull(),
  totalCost: integer("total_cost").notNull().default(0),
  state: text("state").notNull().default("pending"),
});
const auditLogTable = pgTable("read_inline_audit_log", {
  auditId: uuid("audit_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  label: text("label").notNull(),
});
const vaultLogTable = pgTable("read_inline_vault_log", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  secret: text("secret"),
  owner: text("owner").notNull(),
});
const systemItemLogTable = pgTable("read_inline_system_item_log", {
  itemId: uuid("item_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  label: text("label").notNull(),
});
const marksTable = pgTable("read_inline_marks", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
});

const auditExecutor = createEventStoreExecutor(buildEntityTable(auditEntity), auditEntity, {
  entityName: "audit",
});
const vaultExecutor = createEventStoreExecutor(vaultTable, vaultEntity, {
  entityName: "vault",
  encryption: createTestEnvelopeCipher(
    Buffer.from("s3nS!t1vE.kP9xQ2@wN!vL$hR5yT8eU0").toString("base64"),
  ),
});

/** The second aggregate, written straight through the executor as apps do. */
async function writeAudit(db: unknown, label: unknown, user: SessionUser = systemUser) {
  if (!isTenantDb(db)) throw new Error("db is not a TenantDb");
  const outcome = await auditExecutor.create({ label: String(label) }, user, db);
  if (!outcome.isSuccess) throw new Error(`audit write failed: ${outcome.error.message}`);
}
function isTenantDb(db: unknown): db is TenantDb {
  return typeof db === "object" && db !== null && "insertOne" in db;
}

let auditApplies = 0;
beforeEach(() => {
  auditApplies = 0;
});

const feature = defineFeature("inline", (r) => {
  for (const entity of [shipmentEntity, orderEntity, memoEntity, auditEntity]) {
    r.crud(entity, { write: { access }, read: { access } });
  }
  r.entity(vaultEntity);
  r.defineEvent("billed", z.object({ cost: z.number() }), { piiFields: "none" });
  const markRaised = r.defineEvent("mark-raised", z.object({}), { piiFields: "none" });

  r.projection({
    name: "billing",
    source: "shipment",
    table: billingTable,
    apply: {
      "shipment.created": defineApply<{ cargo: string }>(async (event, tx) => {
        const { aggregateId: shipmentId, tenantId, payload } = event;
        await insertOne(tx, billingTable, { shipmentId, tenantId, cargo: payload.cargo });
      }),
      [BILLED]: defineApply<{ cost: number }>(async ({ aggregateId, payload }, tx) => {
        const bill = { totalCost: payload.cost, state: "billed" };
        await updateMany(tx, billingTable, bill, { shipmentId: aggregateId });
      }),
    },
  });
  r.projection({
    name: "audit-log",
    source: "audit",
    table: auditLogTable,
    apply: {
      "audit.created": defineApply<{ label: string }>(async (event, tx) => {
        auditApplies++;
        const { aggregateId: auditId, tenantId, payload } = event;
        if (payload.label === EXPLODING_LABEL) throw new Error("projection failed on purpose");
        await insertOne(tx, auditLogTable, { auditId, tenantId, label: payload.label });
      }),
    },
  });
  r.projection({
    name: "vault-log",
    source: "vault",
    table: vaultLogTable,
    apply: {
      "vault.created": defineApply<{ secret: string; owner: string }>(async (event, tx) => {
        const { aggregateId: id, tenantId, payload } = event;
        const { secret, owner } = payload;
        await insertOne(tx, vaultLogTable, { id, tenantId, secret, owner });
      }),
    },
  });
  r.multiStreamProjection({
    name: "marks",
    table: marksTable,
    apply: {
      [markRaised.name]: async ({ tenantId }, tx) => {
        const db = createTenantDb({
          db: tx,
          tenantId,
          mode: "system",
          reason: "test: msp writes a second aggregate through the executor",
        });
        await writeAudit(db, "from-msp");
      },
    },
  });

  r.writeHandler(
    probeWriteHandler(
      "shipment:append",
      z.object({ aggregateId: z.uuid(), type: z.string(), payload: z.looseObject({}) }),
      (ctx, event) =>
        ctx.events.unsafeAppend({
          ...event,
          blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
          aggregateType: "shipment",
        }),
      access.roles,
    ),
  );
  r.hook({
    type: "postSave",
    target: { allOf: "order" },
    phase: HookPhases.inTransaction,
    handler: ({ data }, ctx) => writeAudit(ctx.db, data["title"]),
  });
  r.hook({
    type: "postSave",
    target: { allOf: "memo" },
    phase: HookPhases.inTransaction,
    handler: async ({ data }, { db }) => {
      if (!isTenantDb(db)) throw new Error("hook ctx.db is not a TenantDb");
      const { tenantId } = admin;
      await writeAudit(createTenantDb({ db: db.unsafeRawAllTenants(), tenantId }), data["title"]);
    },
    escapeHatch: {
      reason: "test: TenantDb rebuilt from unsafeRaw",
      grants: ["systemIdentity", "unsafeRaw"],
    },
  });
  r.job({
    name: "audit",
    trigger: { manual: true },
    retries: 0,
    handler: ({ label }, ctx) => writeAudit(ctx.db, label, ctx.systemUser),
  });
  // Dispatched without a write origin, a job builds its TenantDb without a personal-data gate; one
  // rebuilt from its unsafeRaw() grant must still run the projections.
  r.job({
    name: "audit-via-unsafe-raw",
    trigger: { manual: true },
    retries: 0,
    escapeHatch: {
      reason: "test: TenantDb rebuilt from unsafeRaw inside a job",
      grants: ["unsafeRaw"],
    },
    handler: async ({ label }, ctx) => {
      const { tenantId } = ctx.systemUser;
      const db = createTenantDb({ db: ctx.db.unsafeRawAllTenants(), tenantId });
      await writeAudit(db, label, ctx.systemUser);
    },
  });
});

const systemFeature = defineFeature("inline-system", (r) => {
  r.systemScope();
  const systemAccess = { access: { roles: ["SystemAdmin"] } };
  r.crud(systemItemEntity, { write: systemAccess, read: systemAccess });
  r.projection({
    name: "item-log",
    source: "system-item",
    table: systemItemLogTable,
    apply: {
      "system-item.created": defineApply<{ label: string }>(async (event, tx) => {
        const { aggregateId: itemId, tenantId, payload } = event;
        await insertOne(tx, systemItemLogTable, { itemId, tenantId, label: payload.label });
      }),
    },
  });
});

const stage = pipelineStage({
  features: [feature, systemFeature],
  jobs: { consumerLane: "worker" },
});
const { stack } = stage;
subjectKeysForEachTest();

type Saved = { id: string; data: { version: number } };
const write = (command: string, payload: object) =>
  stack.http.writeOk<Saved>(`inline:write:${command}`, payload, admin);
const createShipment = () => write("shipment:create", { cargo: "Container", status: "loaded" });
const appendTo = (aggregateId: string, type: string, payload: object) =>
  stack.http.write("inline:write:shipment:append", { aggregateId, type, payload }, admin);
const versionAfterUpdate = async (id: string, version: number) =>
  (await write("shipment:update", { id, version, changes: { status: "delivered" } })).data.version;
const rowVersions = async () =>
  (await stage.rows<{ version: number }>(shipmentTable)).map(({ version }) => version);

describe("domain events on the stream of an entity", () => {
  test("reach the projection, count as versions of the row and survive a rebuild", async () => {
    const { id, data } = await createShipment();
    expect(data.version).toBe(1);
    const bill = {
      shipmentId: id,
      tenantId: admin.tenantId,
      cargo: "Container",
      totalCost: 0,
      state: "pending",
    };
    expect(await stage.rows(billingTable)).toEqual([bill]);

    expect((await appendTo(id, BILLED, { cost: 1500 })).status).toBe(200);
    expect(await stage.rows(billingTable)).toEqual([{ ...bill, totalCost: 1500, state: "billed" }]);
    expect(await rowVersions()).toEqual([2]);
    const list = await stack.http.queryOk<{ rows: unknown[] }>(
      "inline:query:shipment:list",
      { limit: 10 },
      admin,
    );
    expect(list.rows).toMatchObject([{ id, version: 2 }]);
    const detail = await stack.http.queryOk("inline:query:shipment:detail", { id }, admin);
    expect(detail).toMatchObject({ id, version: 2 });
    expect(await versionAfterUpdate(id, 2)).toBe(3);

    await appendTo(id, BILLED, { cost: 5 });
    await stage.rebuild("inline:projection:shipment-entity");
    expect(await rowVersions()).toEqual([4]);
    expect(await versionAfterUpdate(id, 4)).toBe(5);

    const stream = { aggregateId: id, aggregateType: "shipment" };
    expect([...(await storedEvents(stage.db, {}))]).toMatchObject([
      { ...stream, type: "shipment.created", version: 1 },
      { ...stream, type: BILLED, version: 2 },
      { ...stream, type: "shipment.updated", version: 3 },
      { ...stream, type: BILLED, version: 4 },
      { ...stream, type: "shipment.updated", version: 5 },
    ]);
  });

  test.each([
    ["of an unregistered type", "inline:event:ghost", {}, 500],
    ["with a payload that breaks its schema", BILLED, { cost: "definitely-not-a-number" }, 400],
  ])("%s are rejected before they are stored", async (_name, type, payload, status) => {
    const { id } = await createShipment();
    expect((await appendTo(id, type, payload)).status).toBe(status);
    const types = (await storedEvents(stage.db, {})).map((event) => event.type);
    expect(types).toEqual(["shipment.created"]);
  });

  test("another tenant's events on the same aggregate id leave the row version alone", async () => {
    const { id } = await createShipment();
    const [created] = await loadAggregate(stage.db, id, admin.tenantId);
    if (created === undefined) throw new Error("created event missing");
    // No ambient tenant scope, as in a job or consumer: only the tenant match keeps the row apart.
    await applyStreamVersionToEntityRow(
      { ...created, tenantId: otherTenant.tenantId, version: 5 },
      shipmentTable,
      withExecutorManagedWrites(stage.db),
    );
    expect(await rowVersions()).toEqual([1]);
    expect(await versionAfterUpdate(id, 1)).toBe(2);
  });
});

describe("executor writes", () => {
  const runAuditJob = (name: string, label: string) =>
    runJob(stack, `inline:job:${name}`, { label, tenantId: admin.tenantId });

  test.each<[string, string, () => Promise<unknown>]>([
    ["a plain CRUD write", "direct", () => write("audit:create", { label: "direct" })],
    ["a hook on ctx.db", "from-hook", () => write("order:create", { title: "from-hook" })],
    ["a hook on unsafeRaw()", "raw-hook", () => write("memo:create", { title: "raw-hook" })],
    ["a job on ctx.db", "from-job", () => runAuditJob("audit", "from-job")],
    ["a job on unsafeRaw()", "raw-job", () => runAuditJob("audit-via-unsafe-raw", "raw-job")],
    [
      "a TenantDb over a raw transaction",
      "raw-tx",
      () =>
        transaction(stage.db, (tx) =>
          writeAudit(createTenantDb({ db: tx, tenantId: admin.tenantId }), "raw-tx"),
        ),
    ],
    [
      "a multi-stream apply",
      "from-msp",
      async () => {
        await stage.append("inline:event:mark-raised");
        await stage.dispatcher.runOnce();
      },
    ],
  ])("%s projects exactly once", async (_name, label, writeThroughExecutor) => {
    await writeThroughExecutor();
    const { tenantId } = admin;
    expect(await stage.rows(auditLogTable)).toEqual([
      { auditId: expect.any(String), tenantId, label },
    ]);
    expect(auditApplies).toBe(1);
  });

  test("a throwing projection fails the hook write: neither aggregate is persisted", async () => {
    const response = await stack.http.write(
      "inline:write:order:create",
      { title: EXPLODING_LABEL },
      admin,
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(auditApplies).toBe(1);
    for (const table of [
      buildEntityTable(orderEntity),
      buildEntityTable(auditEntity),
      auditLogTable,
    ]) {
      expect(await stage.rows(table)).toEqual([]);
    }
  });

  test("a feature in system scope projects over HTTP too", async () => {
    const { id: itemId } = await stack.http.writeOk<Saved>(
      "inline-system:write:system-item:create",
      { label: "widget-a" },
      systemAdmin,
    );
    expect(await stage.rows(systemItemLogTable)).toEqual([
      { itemId, tenantId: systemAdmin.tenantId, label: "widget-a" },
    ]);
  });
});

describe("protected fields", () => {
  const vaultDb = () => createTenantDb({ db: stage.db, tenantId: admin.tenantId });
  const createVault = async () => {
    const values = { label: "vault", secret: "first-secret", owner: "Erika Mustermann" };
    const outcome = await vaultExecutor.create(values, systemUser, vaultDb());
    if (!outcome.isSuccess) throw new Error(outcome.error.message);
    return outcome.data.id;
  };

  test("a projection holds the stored ciphertext, live and after a rebuild", async () => {
    await createVault();
    type Protected = { secret: string; owner: string };
    const [vault] = await stage.rows<Protected>(vaultTable);
    const live = await stage.rows<Protected>(vaultLogTable);

    expect(live).toMatchObject([{ secret: vault?.secret, owner: vault?.owner }]);
    expect(vault?.secret).toBeString();
    expect(vault?.secret).not.toContain("first-secret");
    expect(isPiiCiphertext(vault?.owner)).toBe(true);
    expect(vault?.owner).not.toContain("Erika");

    await stage.rebuild("inline:projection:vault-log");
    expect(await stage.rows(vaultLogTable)).toEqual(live);
  });

  test("an update event leaves the old value of a secret field out of previous", async () => {
    const id = await createVault();
    const changes = { label: "vault-b", secret: "second-secret" };
    const outcome = await vaultExecutor.update({ id, version: 1, changes }, systemUser, vaultDb());
    expect(outcome.isSuccess).toBe(true);

    const [updated, ...others] = await storedEvents(stage.db, { type: "vault.updated" });
    expect(others).toEqual([]);
    expect(updated).toMatchObject({ aggregateId: id, payload: { previous: { label: "vault" } } });
    expect(updated?.payload["previous"]).not.toHaveProperty("secret");
    expect(updated?.payload["changes"]).toHaveProperty("secret");
    expect(JSON.stringify(updated?.payload)).not.toContain("first-secret");
  });
});
