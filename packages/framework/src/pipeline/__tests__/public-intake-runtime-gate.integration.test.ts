// An anonymous caller may only make a handler store personal data when that handler declares
// personalData "public-intake". The handlers here keep personal fields out of their input schema,
// so the check at boot passes and only the gate at runtime can stop the write.
import { beforeEach, describe, expect, test } from "bun:test";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { deriveEntityTableMeta } from "../../db/entity-table-meta.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { runInSavepoint } from "../../db/query.ts";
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
} from "../../engine/index.ts";
import { SYSTEM_ROLE } from "../../engine/system-user.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { asWriteResult, entityWriter, pipelineStage, widgetExecutor } from "./pipeline-stage.ts";

const { admin } = TestUsers;
const LEAK = "leak@example.com";
const SEED = "seed@example.com";
const OVERWRITTEN = "overwritten@example.com";
const PHONE = "+49 30 1234";

const personal = createTextField({ personal: "self", find: "none", default: "" });
const contactEntity = createEntity({
  name: "contact",
  table: "intake_contacts",
  fields: {
    email: personal,
    note: createTextField({ personal: false, reason: "test_fixture", default: "" }),
  },
});
// Without a `table`: the gate must resolve the name derived from the entity.
const leadEntity = createEntity({ name: "intakeLead", fields: { phone: personal } });
// tenancy "global": rows carry SYSTEM_TENANT_ID and are written through db.global().
const globalEntity = createEntity({
  name: "globalContact",
  table: "intake_global_contacts",
  tenancy: "global",
  fields: { email: personal },
});
const contactTable = buildEntityTable(contactEntity);
const leadTable = buildEntityTable(leadEntity);
const globalTable = buildEntityTable(globalEntity);
const contacts = createEventStoreExecutor(contactTable, contactEntity, { entityName: "contact" });
const leads = createEventStoreExecutor(leadTable, leadEntity, { entityName: "intakeLead" });
// The unmanaged meta of a managed table sidesteps the compile-time lock on purpose: only the gate
// at runtime is left to stop the write.
const unmanagedContacts = deriveEntityTableMeta(contactEntity, { source: "unmanaged" });
const insertContact = (db: TenantDb, values: object = { email: LEAK }) =>
  db.insertOne(unmanagedContacts, { ...values });

const ownerFeature = defineFeature("contacts", (r) => {
  for (const entity of [contactEntity, leadEntity, globalEntity]) r.entity(entity);
  const bySystem = { access: { roles: [SYSTEM_ROLE] } };
  r.writeHandler({
    name: "create",
    schema: z.object({ email: z.string() }),
    ...bySystem,
    handler: ({ payload, user }, { db }) => contacts.create(payload, user, db),
  });
  r.writeHandler({
    name: "create-lead",
    schema: z.object({ phone: z.string() }),
    ...bySystem,
    handler: ({ payload, user }, { db }) => leads.create(payload, user, db),
  });
});

type Run = (contactId: string, user: SessionUser, ctx: HandlerContext) => Promise<unknown>;
type Route = {
  readonly run: Run;
  readonly escapeHatch?: EscapeHatchDeclaration;
  /** What is stored once the route may write; before it there is the seeded contact. */
  readonly leaves: readonly string[];
};
const asSystem: EscapeHatchDeclaration = {
  reason: "test: a detour over the system user to prove the gate survives it",
  grants: ["systemIdentity"],
};
const raw: EscapeHatchDeclaration = {
  reason: "test: createTenantDb() built from ctx.db.unsafeRaw() inherits the personal-data gate",
  grants: ["unsafeRaw"],
};
const globalWrites: EscapeHatchDeclaration = {
  reason: "test: db.global() write to prove executor-managed tables stay closed to it",
  grants: ["globalWrites"],
};
const systemDb = (db: Parameters<typeof createTenantDb>[0]["db"], { tenantId }: SessionUser) =>
  createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "test builds a system-mode handle inside a public-intake handler",
  });
const writeAsSystem: Run = (_id, { tenantId }, { dispatch }) =>
  dispatch.writeAs(createSystemUser(tenantId), "contacts:write:create", { email: LEAK });

const added = [LEAK, SEED];
const routes: Readonly<Record<string, Route>> = {
  "direct-insert": { leaves: added, run: (_id, _user, { db }) => insertContact(db) },
  "write-as": { leaves: added, escapeHatch: asSystem, run: writeAsSystem },
  // The origin travels with the root call, not with the system user it switched to.
  "query-as": {
    leaves: added,
    escapeHatch: asSystem,
    run: (_id, { tenantId }, { dispatch }) =>
      dispatch.queryAs(createSystemUser(tenantId), "intake:query:detour", {}),
  },
  "raw-db": {
    leaves: added,
    escapeHatch: raw,
    run: (_id, user, { db }) => insertContact(systemDb(db.unsafeRawAllTenants(), user)),
  },
  // Else a handler could dodge the gate by nesting the write.
  "raw-savepoint": {
    leaves: added,
    escapeHatch: raw,
    run: (_id, user, { db }) =>
      runInSavepoint(db.unsafeRawAllTenants(), (savepoint) =>
        insertContact(systemDb(savepoint, user)),
      ),
  },
  // Raw SQL through the gated proxy stays ungated by decision; the proxy must stay transparent.
  "raw-tagged-query": {
    leaves: added,
    escapeHatch: raw,
    run: async (_id, user, { db }) => {
      const runner = db.unsafeRawAllTenants();
      // @cast-boundary test-fixture — DbRunner's RawClient arm has no tagged-template call
      // signature; the underlying driver instance (postgres-js/Bun.SQL) does.
      const tagged = runner as unknown as (
        strings: TemplateStringsArray,
      ) => Promise<readonly Record<string, unknown>[]>;
      const [row] = await tagged`SELECT 1 AS one`;
      if (row?.["one"] !== 1) throw new Error("tagged query through the proxy failed");
      await insertContact(systemDb(runner, user));
    },
  },
  // The executor does not write through insertOne, so the inherited gate must cover it too.
  "raw-executor": {
    leaves: added,
    escapeHatch: raw,
    run: (_id, user, { db }) =>
      contacts.create({ email: LEAK }, user, systemDb(db.unsafeRawAllTenants(), user)),
  },
  "default-table-write-as": {
    leaves: [PHONE, SEED],
    escapeHatch: asSystem,
    run: (_id, { tenantId }, { dispatch }) =>
      dispatch.writeAs(createSystemUser(tenantId), "contacts:write:create-lead", { phone: PHONE }),
  },
  "update-many": {
    leaves: [OVERWRITTEN],
    run: (id, _user, { db }) => db.updateMany(unmanagedContacts, { email: OVERWRITTEN }, { id }),
  },
  "executor-update": {
    leaves: [OVERWRITTEN],
    run: (id, user, { db }) =>
      contacts.update({ id, changes: { email: OVERWRITTEN } }, user, db, {
        skipOptimisticLock: true,
      }),
  },
};

const ACCESS = {
  undeclared: { roles: ["anonymous"] },
  declared: { roles: ["anonymous"], personalData: "public-intake" },
} as const;
const DECLARATIONS = ["undeclared", "declared"] as const;
const rateLimit = { per: "ip", limit: 1000, windowSeconds: 60 } as const;

const intakeFeature = defineFeature("intake", (r) => {
  const schema = z.object({ id: z.uuid() });
  function write(
    name: string,
    access: { readonly roles: readonly string[] },
    run: Run,
    escapeHatch?: EscapeHatchDeclaration,
  ) {
    r.writeHandler({
      name,
      schema,
      access,
      rateLimit,
      ...(escapeHatch && { escapeHatch }),
      handler: async ({ payload, user }, ctx) => {
        const answer = await run(payload.id, user, ctx);
        // Only a refusal or a saved row passes; a db result is not an answer.
        return asWriteResult(
          answer && typeof answer === "object" && "isSuccess" in answer ? answer : {},
        );
      },
    });
  }

  for (const declaration of DECLARATIONS) {
    const access = ACCESS[declaration];
    for (const [name, { run, escapeHatch }] of Object.entries(routes)) {
      write(`${name}-${declaration}`, access, run, escapeHatch);
    }
    // The hook only runs for a saved row, so the handler saves one without personal data.
    write(`hook-${declaration}`, access, (_id, user, { db }) =>
      widgetExecutor.create({ name: "w" }, user, db),
    );
    r.hook({
      type: "postSave",
      target: `hook-${declaration}`,
      handler: async (_result, ctx) => {
        // @cast-boundary test-fixture — postSave hooks receive HandlerContext as
        // AppContext, whose `db` is typed as the DbConnection|TenantDb union
        // (fail-closed at the outer boundary); at runtime it's always the
        // TenantDb built for this write.
        await insertContact(ctx.db as TenantDb);
      },
    });
    const globalRow = { tenantId: SYSTEM_TENANT_ID, email: LEAK };
    write(
      `global-insert-${declaration}`,
      access,
      (_id, _user, { db }) => db.global(brandWritable(globalTable)).insertOne(globalRow),
      globalWrites,
    );
    write(
      `global-update-${declaration}`,
      access,
      (id, _user, { db }) =>
        db.global(brandWritable(globalTable)).updateMany({ email: OVERWRITTEN }, { id }),
      globalWrites,
    );
    r.queryHandler({
      name: `write-as-${declaration}`,
      schema,
      access,
      rateLimit,
      escapeHatch: asSystem,
      handler: ({ payload, user }, ctx) => writeAsSystem(payload.id, user, ctx),
    });
  }

  r.queryHandler({
    name: "detour",
    schema: z.object({}),
    access: { roles: [SYSTEM_ROLE] },
    handler: (_query, { dispatch }) => dispatch.write("contacts:write:create", { email: LEAK }),
  });
  write("without-personal-data", ACCESS.undeclared, (_id, _user, { db }) =>
    insertContact(db, { note: "x" }),
  );
  write(
    "raw-executor-without-personal-data",
    ACCESS.undeclared,
    (_id, user, { db }) =>
      widgetExecutor.create({ name: "w" }, user, systemDb(db.unsafeRawAllTenants(), user)),
    raw,
  );
  write("default-table-insert", ACCESS.undeclared, (_id, _user, { db }) =>
    db.insertOne(brandWritable(leadTable), { phone: PHONE }),
  );
  write("mixed-roles", { roles: ["anonymous", "Admin"] }, (_id, _user, { db }) =>
    insertContact(db),
  );
  write(
    "signed-in-raw-db",
    { roles: ["Admin"] },
    (_id, user, { db }) => insertContact(systemDb(db.unsafeRawAllTenants(), user)),
    raw,
  );
  // A stream cannot declare public-intake, so an anonymous one is always gated.
  r.streamHandler({
    name: "write-as",
    schema,
    access: { roles: ["anonymous", "Admin"] },
    rateLimit,
    escapeHatch: asSystem,
    handler: async function* ({ payload, user }, ctx) {
      const result = asWriteResult(await writeAsSystem(payload.id, user, ctx));
      yield result.isSuccess ? "written" : result.error.details;
    },
  });
});

const stage = pipelineStage({
  features: [ownerFeature, intakeFeature],
  anonymousAccess: { defaultTenantId: admin.tenantId },
});
const { stack } = stage;
const seeded = entityWriter(stack, contactEntity);
let id: string;
beforeEach(async () => {
  id = await seeded.create({ email: SEED });
});

async function stored(): Promise<unknown[]> {
  const emails = (await stage.rows(contactTable)).map((row) => row["email"]);
  const phones = (await stage.rows(leadTable)).map((row) => row["phone"]);
  return [...emails, ...phones].toSorted();
}
const anonymously = (type: string, route = "write") =>
  stack.http.raw("POST", `/api/${route}`, { type, payload: { id } });

async function expectBlocked(response: Response): Promise<void> {
  expect(response.status).toBe(403);
  const body: unknown = await response.json();
  expect(body).toMatchObject({ error: { details: { reason: "public_intake_required" } } });
  // Strangers read this answer: it must not map the schema.
  expect(body).not.toHaveProperty("error.details.target");
  expect(body).not.toHaveProperty("error.details.fields");
  expect(JSON.stringify(body)).not.toContain(contactTable.tableName);
  expect(await stored()).toEqual([SEED]);
}

describe.each(Object.entries(routes))("an anonymous write by %s", (name, { leaves }) => {
  test("is blocked without the declaration", async () => {
    await expectBlocked(await anonymously(`intake:write:${name}-undeclared`));
  });

  test("is stored with it", async () => {
    expect((await anonymously(`intake:write:${name}-declared`)).status).toBe(200);
    expect(await stored()).toEqual([...leaves]);
  });
});

test("an anonymous insert into a table with a derived name is blocked", async () => {
  await expectBlocked(await anonymously("intake:write:default-table-insert"));
});

// Errors after the commit are only logged, so the outer write is a 200 either way; the widget
// proves that the hook had something to run for.
test.each([
  ["undeclared", [SEED]],
  ["declared", [LEAK, SEED]],
])("an afterCommit hook of an %s handler is gated like it", async (declaration, expected) => {
  expect((await anonymously(`intake:write:hook-${declaration}`)).status).toBe(200);
  expect(await stage.widgetNames()).toEqual(["w"]);
  expect(await stored()).toEqual(expected);
});

describe("needs no declaration", () => {
  test("an anonymous write without personal data", async () => {
    expect((await anonymously("intake:write:without-personal-data")).status).toBe(200);
    expect(await stored()).toEqual(["", SEED]);
    const type = "intake:write:raw-executor-without-personal-data";
    expect((await anonymously(type)).status).toBe(200);
    expect(await stage.widgetNames()).toEqual(["w"]);
  });

  test.each(["mixed-roles", "signed-in-raw-db"])("a signed-in user: %s", async (name) => {
    await stack.http.writeOk(`intake:write:${name}`, { id }, admin);
    expect(await stored()).toEqual([LEAK, SEED]);
  });
});

// db.global() refuses tables that an executor manages; the declaration must not reopen them.
test.each([
  ["insert", "undeclared"],
  ["insert", "declared"],
  ["update", "undeclared"],
  ["update", "declared"],
])("a db.global() %s by an %s handler is refused", async (operation, declaration) => {
  const row = { id, tenantId: SYSTEM_TENANT_ID, email: SEED };
  await seedRows(stack.db, globalTable, [row], {
    projectionOnly: "fixture plants a projection row without its event",
  });
  const response = await anonymously(`intake:write:global-${operation}-${declaration}`);
  expect(response.status).toBe(403);
  expect(await stage.rows(globalTable)).toEqual([expect.objectContaining(row)]);
});

describe("an anonymous batch", () => {
  const batch = (...declarations: (typeof DECLARATIONS)[number][]) => {
    const commands = declarations.map((declaration) => ({
      type: `intake:write:direct-insert-${declaration}`,
      payload: { id },
    }));
    return stack.http.raw("POST", "/api/batch", { commands });
  };

  test("with one undeclared command stores nothing", async () => {
    expect((await batch("declared", "undeclared")).status).toBe(403);
    expect(await stored()).toEqual([SEED]);
  });

  test("of declared commands is stored", async () => {
    expect((await batch("declared", "declared")).status).toBe(200);
    expect(await stored()).toEqual([LEAK, LEAK, SEED]);
  });
});

describe("an anonymous query that writes", () => {
  test("is blocked without the declaration", async () => {
    await expectBlocked(await anonymously("intake:query:write-as-undeclared", "query"));
  });

  test("is stored with it", async () => {
    const response = await anonymously("intake:query:write-as-declared", "query");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { isSuccess: true } });
    expect(await stored()).toEqual([LEAK, SEED]);
  });
});

describe("a stream that writes", () => {
  const type = "intake:stream:write-as";

  test("is blocked for an anonymous caller", async () => {
    const response = await anonymously(type, "stream");
    expect(await response.text()).toContain("public_intake_required");
    expect(await stored()).toEqual([SEED]);
  });

  test("writes for a signed-in user", async () => {
    const headers = { Authorization: `Bearer ${await stack.jwt.sign(admin)}` };
    const body = { type, payload: { id } };
    const response = await stack.http.raw("POST", "/api/stream", body, headers);
    expect(await response.text()).toContain("written");
    expect(await stored()).toEqual([LEAK, SEED]);
  });
});
