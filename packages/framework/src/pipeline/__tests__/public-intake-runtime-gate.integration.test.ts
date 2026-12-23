// Every anonymous handler here keeps personal-data keys out of its own input schema,
// so the static boot check passes and only the runtime gate can stop the write.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  expectSuccess,
  resetTestTables,
  seedRows,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { deriveEntityTableMeta } from "../../db/entity-table-meta.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { runInSavepoint, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { brandWritable } from "../../db/table-introspection.ts";
import { createTenantDb, type TenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  type EscapeHatchDeclaration,
  type HandlerContext,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type WriteResult,
} from "../../engine/index.ts";
import { SYSTEM_ROLE } from "../../engine/system-user.ts";
import type { TenantId } from "../../engine/types/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;
const RATE_LIMIT = { per: "ip", limit: 1000, windowSeconds: 60 } as const;

// --- Feature B: owns the PII-carrying entity ---

const contactEntity = createEntity({
  name: "contact",
  table: "intake_contacts",
  fields: {
    email: createTextField({ personal: "self", find: "none", default: "" }),
    note: createTextField({ personal: false, reason: "test_fixture", default: "" }),
  },
});
const contactTable = buildEntityTable(contactEntity);
const contactDirectTable = deriveEntityTableMeta(contactEntity, { source: "unmanaged" });

// No `table:` override: the gate must resolve the default, entity-name-derived table.
const leadEntity = createEntity({
  name: "intakeLead",
  fields: {
    phone: createTextField({ personal: "self", find: "none", default: "" }),
  },
});
const leadTable = buildEntityTable(leadEntity);

// tenancy "global": rows carry SYSTEM_TENANT_ID and are written through db.global().
const globalContactEntity = createEntity({
  name: "globalContact",
  table: "intake_global_contacts",
  tenancy: "global",
  fields: {
    email: createTextField({ personal: "self", find: "none", default: "" }),
  },
});
const globalContactTable = buildEntityTable(globalContactEntity);

const featureB = defineFeature("intakeb", (r) => {
  r.entity(contactEntity);
  r.entity(globalContactEntity);
  r.entity(leadEntity);

  r.writeHandler({
    name: "create-lead",
    schema: z.object({ phone: z.string() }),
    handler: async (event, ctx) => {
      const crud = createEventStoreExecutor(leadTable, leadEntity, { entityName: "intakeLead" });
      return crud.create({ phone: event.payload.phone }, event.user, ctx.db);
    },
    access: { roles: [SYSTEM_ROLE] },
  });

  r.writeHandler({
    name: "create",
    schema: z.object({ email: z.string(), note: z.string().optional() }),
    handler: async (event, ctx) => {
      const crud = createEventStoreExecutor(contactTable, contactEntity, { entityName: "contact" });
      return crud.create(
        { email: event.payload.email, note: event.payload.note ?? "" },
        event.user,
        ctx.db,
      );
    },
    access: { roles: [SYSTEM_ROLE] },
  });
});

// --- Feature A: anonymous entry points that try to leak B's PII by every route ---

const probeEntity = createEntity({
  name: "probe",
  table: "intake_probes",
  fields: {
    note: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const probeTable = buildEntityTable(probeEntity);

const SUFFIXES = ["no-declare", "declare"] as const;
const ACCESS = {
  "no-declare": { roles: ["anonymous"] },
  declare: { roles: ["anonymous"], personalData: "public-intake" },
} as const;
const DONE = { isSuccess: true, data: { ok: true } } as const;

const systemDb = (db: Parameters<typeof createTenantDb>[0]["db"], tenantId: TenantId) =>
  createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "test builds system-mode handles to seed and inspect public-intake rows",
  });

const createContact = (email: string, note: string, user: SessionUser, db: TenantDb) =>
  createEventStoreExecutor(contactTable, contactEntity, { entityName: "contact" }).create(
    { email, note },
    user,
    db,
  );
const createProbe = (note: string, user: SessionUser, db: TenantDb) =>
  createEventStoreExecutor(probeTable, probeEntity, { entityName: "probe" }).create(
    { note },
    user,
    db,
  );
const insertContact = (db: TenantDb, email: string, note: string) =>
  db.insertOne(contactDirectTable, { email, note });

const detour = (route: string): EscapeHatchDeclaration => ({
  reason: `test: ${route} detour to prove the gate survives it`,
  grants: ["systemIdentity"],
});
const rawHatch: EscapeHatchDeclaration = {
  reason: "test: createTenantDb() built from ctx.db.unsafeRaw() inherits the personal-data gate",
  grants: ["unsafeRaw"],
};
const globalHatch: EscapeHatchDeclaration = {
  reason: "test: db.global() write to prove executor-managed tables stay closed to it",
  grants: ["globalWrites"],
};

type NoteWrite = (
  note: string,
  user: SessionUser,
  ctx: HandlerContext,
) => Promise<WriteResult<unknown>>;

const writeContactAsSystem: NoteWrite = (note, user, ctx) =>
  ctx.dispatch.writeAs(createSystemUser(user.tenantId), "intakeb:write:create", {
    email: "leak-writeas@example.com",
    note,
  });
// The origin travels with the root call, not the identity-switched SYSTEM user.
const writeViaQueryAs: NoteWrite = (note, user, ctx) =>
  ctx.dispatch.queryAs(createSystemUser(user.tenantId), "intakea:query:detour-query", {
    note,
  }) as ReturnType<typeof ctx.dispatch.write>;
const writeThroughRawDb: NoteWrite = async (note, user, ctx) => {
  const db = systemDb(ctx.db.unsafeRawAllTenants(), user.tenantId);
  await insertContact(db, "leak-unsafe-raw@example.com", note);
  return DONE;
};
// The savepoint tx must inherit the gate too, or a handler could dodge it by nesting the write.
const writeInSavepoint: NoteWrite = async (note, user, ctx) => {
  await runInSavepoint(ctx.db.unsafeRawAllTenants(), async (sp) => {
    await insertContact(systemDb(sp, user.tenantId), "leak-unsafe-raw-tx@example.com", note);
  });
  return DONE;
};
// Raw SQL through the gated proxy stays ungated by decision; the proxy must stay transparent.
const writeAfterTaggedQuery: NoteWrite = async (note, user, ctx) => {
  const raw = ctx.db.unsafeRawAllTenants();
  // @cast-boundary test-fixture — DbRunner's RawClient arm has no tagged-template call
  // signature; the underlying driver instance (postgres-js/Bun.SQL) does.
  const tagged = raw as unknown as (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<readonly Record<string, unknown>[]>;
  const rows = await tagged`SELECT 1 AS one`;
  if (rows[0]?.["one"] !== 1) throw new Error("tagged query through the proxy failed");
  await insertContact(systemDb(raw, user.tenantId), "leak-unsafe-raw-tagged@example.com", note);
  return DONE;
};

const featureA = defineFeature("intakea", (r) => {
  r.entity(probeEntity);

  const noteWrite = (
    name: string,
    access: (typeof ACCESS)[keyof typeof ACCESS] | { readonly roles: readonly string[] },
    write: NoteWrite,
    escapeHatch?: EscapeHatchDeclaration,
  ) =>
    r.writeHandler({
      name,
      schema: z.object({ note: z.string() }),
      handler: async (event, ctx) => write(event.payload.note, event.user, ctx),
      access,
      rateLimit: RATE_LIMIT,
      ...(escapeHatch && { escapeHatch }),
    });

  for (const suffix of SUFFIXES) {
    const access = ACCESS[suffix];

    noteWrite(`direct-insert-${suffix}`, access, async (note, _user, ctx) => {
      // The unmanaged meta of a managed table sidesteps the compile-time lock on purpose: the test
      // proves the RUNTIME gate stops the write.
      await insertContact(ctx.db, "leak-direct@example.com", note);
      return DONE;
    });
    noteWrite(`writeas-${suffix}`, access, writeContactAsSystem, detour("writeAs"));
    // postSave only fires for a genuine SaveContext: write a harmless non-PII probe to trigger it.
    noteWrite(`hook-${suffix}`, access, (note, user, ctx) => createProbe(note, user, ctx.db));
    r.hook({
      type: "postSave",
      target: `hook-${suffix}`,
      handler: async (_result, ctx) => {
        // @cast-boundary test-fixture — postSave hooks receive HandlerContext as
        // AppContext, whose `db` is typed as the DbConnection|TenantDb union
        // (fail-closed at the outer boundary); at runtime it's always the
        // TenantDb built for this write.
        const db = ctx.db as TenantDb;
        await insertContact(db, "leak-hook@example.com", "from-afterCommit-hook");
      },
    });
    noteWrite(`queryas-${suffix}`, access, writeViaQueryAs, detour("queryAs"));
    noteWrite(`unsafe-raw-tenant-db-${suffix}`, access, writeThroughRawDb, rawHatch);
    noteWrite(`unsafe-raw-savepoint-tenant-db-${suffix}`, access, writeInSavepoint, rawHatch);

    for (const [path, mutate] of [
      [
        "update-many",
        async (id: string, _user: SessionUser, db: TenantDb) => {
          await db.updateMany(contactDirectTable, { email: "overwritten@example.com" }, { id });
          return DONE;
        },
      ],
      [
        "executor-update",
        (id: string, user: SessionUser, db: TenantDb) =>
          createEventStoreExecutor(contactTable, contactEntity, { entityName: "contact" }).update(
            { id, changes: { email: "overwritten@example.com" } },
            user,
            db,
            { skipOptimisticLock: true },
          ),
      ],
    ] as const) {
      r.writeHandler({
        name: `${path}-${suffix}`,
        schema: z.object({ id: z.uuid() }),
        handler: async (event, ctx) => mutate(event.payload.id, event.user, ctx.db),
        access,
        rateLimit: RATE_LIMIT,
      });
    }

    r.writeHandler({
      name: `global-insert-${suffix}`,
      schema: z.object({ note: z.string() }),
      handler: async (_event, ctx) => {
        await ctx.db
          .global(brandWritable(globalContactTable))
          .insertOne({ tenantId: SYSTEM_TENANT_ID, email: "leak-global@example.com" });
        return DONE;
      },
      access,
      rateLimit: RATE_LIMIT,
      escapeHatch: globalHatch,
    });
    r.writeHandler({
      name: `global-update-many-${suffix}`,
      schema: z.object({ id: z.uuid() }),
      handler: async (event, ctx) => {
        await ctx.db
          .global(brandWritable(globalContactTable))
          .updateMany({ email: "overwritten-global@example.com" }, { id: event.payload.id });
        return DONE;
      },
      access,
      rateLimit: RATE_LIMIT,
      escapeHatch: globalHatch,
    });
    r.queryHandler({
      name: `anonymous-query-writeas-${suffix}`,
      schema: z.object({ note: z.string() }),
      handler: async (event, ctx) => writeContactAsSystem(event.payload.note, event.user, ctx),
      access,
      rateLimit: RATE_LIMIT,
      escapeHatch: detour("anonymous query root"),
    });
  }

  r.queryHandler({
    name: "detour-query",
    schema: z.object({ note: z.string() }),
    handler: async (event, ctx) =>
      ctx.dispatch.write("intakeb:write:create", {
        email: "leak-queryas@example.com",
        note: event.payload.note,
      }),
    access: { roles: [SYSTEM_ROLE] },
  });
  noteWrite("default-table-insert-no-declare", ACCESS["no-declare"], async (_note, _user, ctx) => {
    await ctx.db.insertOne(brandWritable(leadTable), { phone: "+49 30 1234" });
    return DONE;
  });
  noteWrite(
    "default-table-writeas-no-declare",
    ACCESS["no-declare"],
    (_note, user, ctx) =>
      ctx.dispatch.writeAs(createSystemUser(user.tenantId), "intakeb:write:create-lead", {
        phone: "+49 30 5678",
      }),
    detour("writeAs"),
  );
  // A stream can never declare public-intake, so an anonymous stream root is always gated.
  r.streamHandler({
    name: "writeas-detour",
    schema: z.object({ note: z.string() }),
    handler: async function* (query, ctx) {
      const result = await writeContactAsSystem(query.payload.note, query.user, ctx);
      yield result.isSuccess ? "written" : (result.error.details as { reason?: string })?.reason;
    },
    access: { roles: ["anonymous", "Admin"] },
    rateLimit: RATE_LIMIT,
    escapeHatch: detour("stream root"),
  });
  noteWrite("non-pii-insert", ACCESS["no-declare"], async (note, _user, ctx) => {
    await ctx.db.insertOne(contactDirectTable, { note });
    return DONE;
  });
  noteWrite("mixed-role-insert", { roles: ["anonymous", "Admin"] }, async (note, _user, ctx) => {
    await insertContact(ctx.db, "leak-mixed-role@example.com", note);
    return DONE;
  });
  noteWrite("unsafe-raw-tagged-query-declare", ACCESS.declare, writeAfterTaggedQuery, rawHatch);
  // Authenticated root: ctx.db carries no personal-data gate to inherit.
  noteWrite(
    "unsafe-raw-tenant-db-authenticated",
    { roles: ["Admin"] },
    writeThroughRawDb,
    rawHatch,
  );
  // The CRUD executor writes through assertPersonalDataWrite, not insertOne: a gate inherited only
  // from the runner must cover that path too, and must let non-PII events and projections through.
  noteWrite(
    "unsafe-raw-executor-no-declare",
    ACCESS["no-declare"],
    (note, user, ctx) => {
      const db = systemDb(ctx.db.unsafeRawAllTenants(), user.tenantId);
      return createContact("leak-unsafe-raw-executor@example.com", note, user, db);
    },
    rawHatch,
  );
  noteWrite(
    "unsafe-raw-executor-non-pii-no-declare",
    ACCESS["no-declare"],
    (note, user, ctx) =>
      createProbe(note, user, systemDb(ctx.db.unsafeRawAllTenants(), user.tenantId)),
    rawHatch,
  );
});

describe("public-intake runtime gate", () => {
  const stack = setupTestStackForSuite(() => ({
    features: [featureB, featureA],
    anonymousAccess: { defaultTenantId: TENANT_ID },
  }));

  beforeEach(async () => {
    await resetTestTables(stack.db, [
      contactTable,
      probeTable,
      leadTable,
      globalContactTable,
      eventsTable,
    ]);
  });

  const contacts = () => selectMany(stack.db, contactTable);
  const probes = () => selectMany(stack.db, probeTable);
  const send = (type: string, payload: object = { note: "x" }, route = "write") =>
    stack.http.raw("POST", `/api/${route}`, { type, payload });

  async function expectBlocked(res: Response): Promise<unknown> {
    expect(res.status).toBe(403);
    const body: unknown = await res.json();
    expect(body).toMatchObject({ error: { details: { reason: "public_intake_required" } } });
    return body;
  }

  test("(a) direct ctx.db.insertOne on a foreign PII table — blocked without declaration", async () => {
    const body = await expectBlocked(await send("intakea:write:direct-insert-no-declare"));
    // The 403 reaches anonymous callers: it must not map the schema.
    expect(body).not.toHaveProperty("error.details.target");
    expect(body).not.toHaveProperty("error.details.fields");
    expect(JSON.stringify(body)).not.toContain(contactTable.tableName);
    expect(await contacts()).toHaveLength(0);
  });

  test.each([
    ["(b) ctx.dispatch.writeAs(SYSTEM, ...) detour", "writeas"],
    ["(d) write -> queryAs(SYSTEM) -> the query handler's ctx.dispatch.write", "queryas"],
    ["(g) createTenantDb(ctx.db.unsafeRaw(), ...)", "unsafe-raw-tenant-db"],
    ["(g) createTenantDb(tx, ...) inside savepoint()", "unsafe-raw-savepoint-tenant-db"],
    ["(g) executor.create through an inherited-gate TenantDb", "unsafe-raw-executor"],
  ])("%s — blocked without declaration", async (_name, handler) => {
    await expectBlocked(await send(`intakea:write:${handler}-no-declare`));
    expect(await contacts()).toHaveLength(0);
  });

  test.each([
    ["(a) direct ctx.db.insertOne — allowed once declared", "direct-insert-declare"],
    ["(b) writeAs(SYSTEM) detour — allowed once declared", "writeas-declare"],
    ["(d) queryAs(SYSTEM) detour — allowed once declared", "queryas-declare"],
    ["(e) anonymous write of a non-PII field only — no declaration needed", "non-pii-insert"],
    ["(g) createTenantDb(unsafeRaw) — allowed once declared", "unsafe-raw-tenant-db-declare"],
    ["(g) inside savepoint() — allowed once declared", "unsafe-raw-savepoint-tenant-db-declare"],
    ["(g) tagged-template query through the gated proxy", "unsafe-raw-tagged-query-declare"],
  ])("%s", async (_name, handler) => {
    const res = await send(`intakea:write:${handler}`);
    expect(res.status).toBe(200);
    expect(await contacts()).toHaveLength(1);
  });

  test.each([
    ["(f) authenticated user on a mixed-role handler (anonymous + Admin)", "mixed-role-insert"],
    [
      "(g) authenticated session on unsafeRaw->createTenantDb",
      "unsafe-raw-tenant-db-authenticated",
    ],
  ])("%s — allowed without declaration", async (_name, handler) => {
    const res = await stack.http.write(`intakea:write:${handler}`, { note: "x" }, TestUsers.admin);
    expect(res.status).toBe(200);
    expect(await contacts()).toHaveLength(1);
  });

  test("(g) executor.create of a non-PII field through an inherited-gate TenantDb — allowed", async () => {
    const res = await send("intakea:write:unsafe-raw-executor-non-pii-no-declare");
    expect(res.status).toBe(200);
    expect(await probes()).toHaveLength(1);
  });

  // afterCommit errors are only logged and flushed before the response, so the outer write is 200;
  // the probe row proves the hook ran and was gated.
  test.each([
    ["blocked without declaration", "no-declare", 0],
    ["allowed once declared", "declare", 1],
  ])("(c) afterCommit postSave hook writing foreign PII — %s", async (_name, suffix, written) => {
    const res = await send(`intakea:write:hook-${suffix}`);
    expect(res.status).toBe(200);
    expect(await probes()).toHaveLength(1);
    expect(await contacts()).toHaveLength(written);
  });

  test("default entity table name — insertOne and executor create both blocked", async () => {
    await expectBlocked(await send("intakea:write:default-table-insert-no-declare"));
    await expectBlocked(await send("intakea:write:default-table-writeas-no-declare"));
    expect(await selectMany(stack.db, leadTable)).toHaveLength(0);
  });

  describe("update paths on a foreign PII table", () => {
    const paths = ["update-many", "executor-update"];
    const SEED_EMAIL = "seed@example.com";

    async function seedContact(): Promise<string> {
      const db = systemDb(stack.db, TENANT_ID);
      const created = await createContact(SEED_EMAIL, "seed", TestUsers.admin, db);
      expectSuccess(created);
      return String(created.data.id);
    }

    async function storedEmail(id: string): Promise<unknown> {
      const rows = await selectMany<Record<string, unknown>>(stack.db, contactTable, { id });
      return rows[0]?.["email"];
    }

    test.each(paths)("%s — blocked without declaration, row untouched", async (path) => {
      const id = await seedContact();
      await expectBlocked(await send(`intakea:write:${path}-no-declare`, { id }));
      expect(await storedEmail(id)).toBe(SEED_EMAIL);
    });

    test.each(paths)("%s — allowed once declared", async (path) => {
      const id = await seedContact();
      const res = await send(`intakea:write:${path}-declare`, { id });
      expect(res.status).toBe(200);
      expect(await storedEmail(id)).toBe("overwritten@example.com");
    });
  });

  // db.global() refuses executor-managed tables outright: a declaration must not reopen it.
  describe("db.global() writes on an executor-managed table", () => {
    const globalRows = () => selectMany<Record<string, unknown>>(stack.db, globalContactTable);

    test.each(SUFFIXES)("global insertOne — rejected (%s), nothing stored", async (suffix) => {
      const res = await send(`intakea:write:global-insert-${suffix}`);
      expect(res.status).toBe(403);
      expect(await globalRows()).toHaveLength(0);
    });

    test.each(SUFFIXES)("global updateMany — rejected (%s), row untouched", async (suffix) => {
      const id = crypto.randomUUID();
      await seedRows(
        stack.db,
        globalContactTable,
        [{ id, tenantId: SYSTEM_TENANT_ID, email: "seed-global@example.com" }],
        { projectionOnly: "fixture plants a projection row without its event" },
      );
      const res = await send(`intakea:write:global-update-many-${suffix}`, { id });
      expect(res.status).toBe(403);
      expect((await globalRows())[0]?.["email"]).toBe("seed-global@example.com");
    });
  });

  describe("dispatcher.batch with mixed declarations", () => {
    const insert = (suffix: (typeof SUFFIXES)[number]) => ({
      type: `intakea:write:direct-insert-${suffix}`,
      payload: { note: "x" },
    });
    const batch = (...commands: ReturnType<typeof insert>[]) =>
      stack.http.raw("POST", "/api/batch", { commands });

    test("one undeclared command in an anonymous batch fails it and rolls the declared one back", async () => {
      const res = await batch(insert("declare"), insert("no-declare"));
      expect(res.status).toBe(403);
      expect(await contacts()).toHaveLength(0);
    });

    test("an anonymous batch whose commands all declare public-intake commits both", async () => {
      const res = await batch(insert("declare"), insert("declare"));
      expect(res.status).toBe(200);
      expect(await contacts()).toHaveLength(2);
    });
  });

  describe("anonymous query root", () => {
    const queryWriteAs = (suffix: string) =>
      send(`intakea:query:anonymous-query-writeas-${suffix}`, { note: "x" }, "query");

    test("nested write of foreign PII is blocked without a public-intake declaration", async () => {
      // A returned query failure answers with its own status.
      await expectBlocked(await queryWriteAs("no-declare"));
      expect(await contacts()).toHaveLength(0);
    });

    test("nested write of foreign PII is allowed once the query handler declares it", async () => {
      const res = await queryWriteAs("declare");
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ data: { isSuccess: true } });
      expect(await contacts()).toHaveLength(1);
    });
  });

  describe("anonymous stream root", () => {
    const type = "intakea:stream:writeas-detour";

    test("a stream handler's ctx.dispatch.writeAs detour onto foreign PII is blocked", async () => {
      const res = await send(type, { note: "x" }, "stream");
      expect(await res.text()).toContain("public_intake_required");
      expect(await contacts()).toHaveLength(0);
    });

    test("the same stream handler for an authenticated caller writes normally", async () => {
      const headers = { Authorization: `Bearer ${await stack.jwt.sign(TestUsers.admin)}` };
      const payload = { note: "x" };
      const res = await stack.http.raw("POST", "/api/stream", { type, payload }, headers);
      expect(await res.text()).toContain("written");
      expect(await contacts()).toHaveLength(1);
    });
  });
});
