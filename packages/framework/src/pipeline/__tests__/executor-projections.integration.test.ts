// EventStoreExecutor writes made through a dispatcher- or job-runner-built
// TenantDb run the registry's custom projections themselves: a hook or job that
// creates a second aggregate no longer leaves its read model stale, and the
// dispatcher's own projection pass does not apply the same event twice.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  createTestEnvelopeCipher,
  resetPiiSubjectKmsForTests,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  resetEventStore,
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import * as z from "zod";
import { configurePiiSubjectKms, InMemoryKmsAdapter, isPiiCiphertext } from "../../crypto/index.ts";
import { table as pgTable, text as pgText, uuid as pgUuid } from "../../db/dialect.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { asRawClient, insertOne, selectMany, transaction } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
  HookPhases,
} from "../../engine/index.ts";
import { createSystemUser } from "../../engine/system-user.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { rebuildProjection } from "../projection-rebuild.ts";

const orderEntity = createEntity({
  name: "order",
  table: "read_exproj_orders",
  fields: { title: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const memoEntity = createEntity({
  name: "memo",
  table: "read_exproj_memos",
  fields: { text: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const auditEntity = createEntity({
  name: "audit",
  table: "read_exproj_audits",
  fields: { label: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const auditTable = buildEntityTable(auditEntity);

const vaultEntity = createEntity({
  name: "vault",
  table: "read_exproj_vaults",
  fields: {
    label: createTextField({ personal: false, reason: "test_fixture", required: true }),
    secret: createTextField({
      personal: false,
      reason: "test_fixture",
      sensitive: true,
      encrypted: true,
    }),
  },
});
const vaultTable = buildEntityTable(vaultEntity);
const VAULT_KEY = Buffer.from("s3nS!t1vE.kP9xQ2@wN!vL$hR5yT8eU0").toString("base64");
const vaultExecutor = createEventStoreExecutor(vaultTable, vaultEntity, {
  entityName: "vault",
  encryption: createTestEnvelopeCipher(VAULT_KEY),
});
const vaultLogTable = pgTable("read_exproj_vault_log", {
  vaultId: pgUuid("vault_id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
  label: pgText("label").notNull(),
  secret: pgText("secret"),
});

const contactEntity = createEntity({
  name: "contact",
  table: "read_exproj_contacts",
  fields: {
    fullName: createTextField({ required: true, maxLength: 100, personal: "self", find: "none" }),
  },
});
const contactTable = buildEntityTable(contactEntity);
const contactExecutor = createEventStoreExecutor(contactTable, contactEntity, {
  entityName: "contact",
});
const contactLogTable = pgTable("read_exproj_contact_log", {
  contactId: pgUuid("contact_id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
  fullName: pgText("full_name").notNull(),
});

const auditExecutor = createEventStoreExecutor(auditTable, auditEntity, { entityName: "audit" });

const auditLogTable = pgTable("read_exproj_audit_log", {
  auditId: pgUuid("audit_id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
  label: pgText("label").notNull(),
});

const mspMarksTable = pgTable("read_exproj_msp_marks", {
  id: pgUuid("id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
});

function isTenantDb(db: unknown): db is TenantDb {
  return typeof db === "object" && db !== null && "insertOne" in db;
}

const admin = TestUsers.admin;
const FAILING_LABEL = "projection-explodes";
const projectionCalls: string[] = [];

const exprojFeature = defineFeature("exproj", (r) => {
  r.entity(orderEntity);
  r.entity(auditEntity);
  r.entity(memoEntity);
  r.entity(vaultEntity);
  r.entity(contactEntity);

  r.projection({
    name: "contact-log",
    source: "contact",
    table: contactLogTable,
    apply: {
      "contact.created": async (event, tx) => {
        const payload = event.payload as { fullName: string };
        await insertOne(tx, contactLogTable, {
          contactId: event.aggregateId,
          tenantId: event.tenantId,
          fullName: payload.fullName,
        });
      },
    },
  });

  r.projection({
    name: "audit-log",
    source: "audit",
    table: auditLogTable,
    apply: {
      "audit.created": async (event, tx) => {
        const payload = event.payload as { label: string };
        projectionCalls.push(event.aggregateId);
        if (payload.label === FAILING_LABEL) throw new Error("projection failed on purpose");
        await insertOne(tx, auditLogTable, {
          auditId: event.aggregateId,
          tenantId: event.tenantId,
          label: payload.label,
        });
      },
    },
  });

  r.projection({
    name: "vault-log",
    source: "vault",
    table: vaultLogTable,
    apply: {
      "vault.created": async (event, tx) => {
        const payload = event.payload as { label: string; secret?: string };
        await insertOne(tx, vaultLogTable, {
          vaultId: event.aggregateId,
          tenantId: event.tenantId,
          label: payload.label,
          secret: payload.secret ?? null,
        });
      },
    },
  });

  const markRaised = r.defineEvent("mark-raised", z.object({}), { piiFields: "none" });

  r.multiStreamProjection({
    name: "exproj-msp",
    table: mspMarksTable,
    apply: {
      [markRaised.name]: async (event, tx) => {
        const tenantDb = createTenantDb({
          db: tx,
          tenantId: event.tenantId,
          mode: "system",
          reason: "test: msp writes a second aggregate through the executor",
        });
        const outcome = await auditExecutor.create(
          { label: "from-msp" },
          createSystemUser(event.tenantId),
          tenantDb,
        );
        if (!outcome.isSuccess) throw new Error("msp audit write failed");
      },
    },
  });

  r.writeHandler({
    name: "mark:raise",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      const id = crypto.randomUUID();
      await ctx.events.unsafeAppend({
        aggregateId: id,
        blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
        aggregateType: "audit",
        type: markRaised.name,
        payload: {},
      });
      return { isSuccess: true, data: { id } };
    },
    access: { roles: ["Admin"] },
  });

  r.writeHandler(defineEntityCreateHandler("order", orderEntity, { access: { roles: ["Admin"] } }));
  r.writeHandler(defineEntityCreateHandler("audit", auditEntity, { access: { roles: ["Admin"] } }));
  r.writeHandler(defineEntityCreateHandler("memo", memoEntity, { access: { roles: ["Admin"] } }));

  // The second aggregate is written straight through the executor, as apps do.
  r.hook({
    type: "postSave",
    target: { allOf: "order" },
    handler: async (result, ctx) => {
      if (!isTenantDb(ctx.db)) throw new Error("hook ctx.db is not a TenantDb");
      const outcome = await auditExecutor.create(
        { label: String(result.data["title"]) },
        createSystemUser(admin.tenantId),
        ctx.db,
      );
      if (!outcome.isSuccess) throw new Error("hook audit write failed");
    },
    phase: HookPhases.inTransaction,
  });

  r.hook({
    type: "postSave",
    target: { allOf: "memo" },
    handler: async (result, ctx) => {
      if (!isTenantDb(ctx.db)) throw new Error("hook ctx.db is not a TenantDb");
      const ownTenantDb = createTenantDb({
        db: ctx.db.unsafeRawAllTenants(),
        tenantId: admin.tenantId,
      });
      const outcome = await auditExecutor.create(
        { label: String(result.data["text"]) },
        createSystemUser(admin.tenantId),
        ownTenantDb,
      );
      if (!outcome.isSuccess) throw new Error("hook audit write via unsafeRaw failed");
    },
    phase: HookPhases.inTransaction,
    escapeHatch: {
      reason: "test: TenantDb rebuilt from unsafeRaw",
      grants: ["systemIdentity", "unsafeRaw"],
    },
  });

  // A job dispatched without a write origin builds its TenantDb without a personal-data gate;
  // a TenantDb rebuilt from its unsafeRaw() grant must still run the custom projections.
  r.job({
    name: "make-audit-via-unsafe-raw",
    trigger: { manual: true },
    retries: 0,
    escapeHatch: {
      reason: "test: TenantDb rebuilt from unsafeRaw inside a job",
      grants: ["unsafeRaw"],
    },
    handler: async (payload, ctx) => {
      const label = payload["label"];
      if (typeof label !== "string") throw new Error("make-audit-via-unsafe-raw needs a label");
      const ownTenantDb = createTenantDb({
        db: ctx.db.unsafeRawAllTenants(),
        tenantId: ctx.systemUser.tenantId,
      });
      const outcome = await auditExecutor.create({ label }, ctx.systemUser, ownTenantDb);
      if (!outcome.isSuccess) throw new Error("job audit write via unsafeRaw failed");
    },
  });

  r.job({
    name: "make-audit",
    trigger: { manual: true },
    retries: 0,
    handler: async (payload, ctx) => {
      const label = payload["label"];
      if (typeof label !== "string") throw new Error("make-audit needs a label");
      const outcome = await auditExecutor.create({ label }, ctx.systemUser, ctx.db);
      if (!outcome.isSuccess) throw new Error("job audit write failed");
    },
  });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({ features: [exprojFeature], jobs: { consumerLane: "worker" } });
  await unsafeCreateEntityTable(stack.db, orderEntity, "order");
  await unsafeCreateEntityTable(stack.db, auditEntity, "audit");
  await unsafeCreateEntityTable(stack.db, memoEntity, "memo");
  await unsafeCreateEntityTable(stack.db, vaultEntity, "vault");
  await unsafeCreateEntityTable(stack.db, contactEntity, "contact");
});

afterAll(async () => {
  await stack.cleanup();
});

afterEach(async () => {
  projectionCalls.length = 0;
  await resetEventStore(stack, [
    "read_exproj_orders",
    "read_exproj_audits",
    "read_exproj_memos",
    "read_exproj_audit_log",
    "read_exproj_msp_marks",
    "read_exproj_vaults",
    "read_exproj_vault_log",
    "read_exproj_contacts",
    "read_exproj_contact_log",
  ]);
});

async function logRows(): Promise<readonly { label: string }[]> {
  return selectMany<{ label: string }>(stack.db, auditLogTable);
}

describe("executor writes run custom projections", () => {
  test("a hook that creates a second aggregate through the executor updates its projection", async () => {
    await stack.http.writeOk("exproj:write:order:create", { title: "order-one" }, admin);

    const rows = await logRows();
    expect(rows.map((row) => row.label)).toEqual(["order-one"]);
    expect(projectionCalls).toHaveLength(1);
  });

  test("a TenantDb a hook rebuilds from ctx.db.unsafeRaw() projects exactly once", async () => {
    await stack.http.writeOk("exproj:write:memo:create", { text: "via-unsafe-raw" }, admin);

    expect((await logRows()).map((row) => row.label)).toEqual(["via-unsafe-raw"]);
    expect(projectionCalls).toHaveLength(1);
  });

  test("a plain CRUD write over HTTP projects exactly once", async () => {
    await stack.http.writeOk("exproj:write:audit:create", { label: "direct" }, admin);

    expect((await logRows()).map((row) => row.label)).toEqual(["direct"]);
    expect(projectionCalls).toHaveLength(1);
  });

  test("an executor write on a TenantDb built over a raw transaction projects exactly once", async () => {
    await transaction(stack.db, async (tx) => {
      const tenantDb = createTenantDb({ db: tx, tenantId: admin.tenantId });
      const outcome = await auditExecutor.create(
        { label: "raw-tx" },
        createSystemUser(admin.tenantId),
        tenantDb,
      );
      expect(outcome.isSuccess).toBe(true);
    });

    expect((await logRows()).map((row) => row.label)).toEqual(["raw-tx"]);
    expect(projectionCalls).toHaveLength(1);
  });

  test("a multi-stream projection apply that writes through the executor projects", async () => {
    await stack.http.writeOk("exproj:write:mark:raise", {}, admin);
    await stack.eventDispatcher?.runOnce();

    expect((await logRows()).map((row) => row.label)).toContain("from-msp");
    expect(projectionCalls).toHaveLength(1);
  });

  test("a throwing projection fails the hook write: neither aggregate is persisted", async () => {
    const res = await stack.http.write(
      "exproj:write:order:create",
      { title: FAILING_LABEL },
      admin,
    );
    expect(res.status).toBeGreaterThanOrEqual(400);

    expect(await selectMany(stack.db, buildEntityTable(orderEntity))).toHaveLength(0);
    expect(await selectMany(stack.db, auditTable)).toHaveLength(0);
    expect(await logRows()).toHaveLength(0);
  });

  test("a job writing through the executor projects too", async () => {
    await stack.jobRunner?.dispatch("exproj:job:make-audit", {
      label: "from-job",
      tenantId: admin.tenantId,
    });

    await waitFor(async () => {
      expect((await logRows()).map((row) => row.label)).toEqual(["from-job"]);
    });
    expect(projectionCalls).toHaveLength(1);
  });

  test("a job writing through a TenantDb rebuilt from ctx.db.unsafeRaw() projects exactly once", async () => {
    await stack.jobRunner?.dispatch("exproj:job:make-audit-via-unsafe-raw", {
      label: "from-job-unsafe-raw",
      tenantId: admin.tenantId,
    });

    await waitFor(async () => {
      expect((await logRows()).map((row) => row.label)).toEqual(["from-job-unsafe-raw"]);
    });
    expect(projectionCalls).toHaveLength(1);
  });
});

describe("live projections of entity events see the stored event", () => {
  test("a projection over an encrypted sensitive field holds the same ciphertext live and after a rebuild", async () => {
    await transaction(stack.db, async (tx) => {
      const tenantDb = createTenantDb({ db: tx, tenantId: admin.tenantId });
      const outcome = await vaultExecutor.create(
        { label: "vault-one", secret: "plain-secret" },
        createSystemUser(admin.tenantId),
        tenantDb,
      );
      expect(outcome.isSuccess).toBe(true);
    });

    const stored = (await asRawClient(stack.db).unsafe(
      `SELECT secret FROM read_exproj_vaults LIMIT 1`,
    )) as Array<{ secret: string }>;
    const liveRows = await selectMany<{ secret: string | null }>(stack.db, vaultLogTable);
    expect(liveRows).toHaveLength(1);
    expect(liveRows[0]?.secret).not.toBeNull();
    expect(liveRows[0]?.secret).not.toBe("plain-secret");
    expect(liveRows[0]?.secret).toBe(stored[0]?.secret);

    await rebuildProjection("exproj:projection:vault-log", {
      db: stack.db,
      registry: stack.registry,
    });
    const rebuiltRows = await selectMany<{ secret: string | null }>(stack.db, vaultLogTable);
    expect(rebuiltRows.map((row) => row.secret)).toEqual(liveRows.map((row) => row.secret));
  });

  test("an update event keeps the old value of an encrypted or secret field in previous only as ciphertext", async () => {
    const created = await transaction(stack.db, async (tx) =>
      vaultExecutor.create(
        { label: "vault-two", secret: "first-secret" },
        createSystemUser(admin.tenantId),
        createTenantDb({ db: tx, tenantId: admin.tenantId }),
      ),
    );
    if (!created.isSuccess) throw new Error("create failed");
    const id = String(created.data.id);
    await transaction(stack.db, async (tx) => {
      const outcome = await vaultExecutor.update(
        { id, version: 1, changes: { label: "vault-two-b", secret: "second-secret" } },
        createSystemUser(admin.tenantId),
        createTenantDb({ db: tx, tenantId: admin.tenantId }),
      );
      expect(outcome.isSuccess).toBe(true);
    });

    const events = (await asRawClient(stack.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE aggregate_id = $1 AND type = 'vault.updated'`,
      [id],
    )) as Array<{
      payload: { previous: Record<string, unknown>; changes: Record<string, unknown> };
    }>;
    expect(events).toHaveLength(1);
    const previousSecret = events[0]?.payload.previous["secret"];
    expect(events[0]?.payload.previous["label"]).toBe("vault-two");
    expect(typeof previousSecret).toBe("string");
    expect(previousSecret).not.toBe("first-secret");
    expect(events[0]?.payload.changes).toHaveProperty("secret");
  });

  test("a projection over a pii field holds the same ciphertext live and after a rebuild", async () => {
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    try {
      await transaction(stack.db, async (tx) => {
        const tenantDb = createTenantDb({ db: tx, tenantId: admin.tenantId });
        const outcome = await contactExecutor.create(
          { fullName: "Erika Mustermann" },
          createSystemUser(admin.tenantId),
          tenantDb,
        );
        expect(outcome.isSuccess).toBe(true);
      });

      const liveRows = await selectMany<{ fullName: string }>(stack.db, contactLogTable);
      expect(liveRows).toHaveLength(1);
      expect(isPiiCiphertext(liveRows[0]?.fullName)).toBe(true);
      expect(liveRows[0]?.fullName).not.toContain("Erika");

      await rebuildProjection("exproj:projection:contact-log", {
        db: stack.db,
        registry: stack.registry,
      });
      const rebuiltRows = await selectMany<{ fullName: string }>(stack.db, contactLogTable);
      expect(rebuiltRows.map((row) => row.fullName)).toEqual(liveRows.map((row) => row.fullName));
    } finally {
      resetPiiSubjectKmsForTests();
    }
  });
});
