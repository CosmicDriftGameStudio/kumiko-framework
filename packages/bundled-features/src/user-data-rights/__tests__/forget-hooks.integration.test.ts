// What the cleanup guarantees to the delete hooks of features: order, strategy, registry, and that
// a hook which cannot erase is not taken for a success.
import { beforeAll, describe, expect, test } from "bun:test";
import { configuredPiiSubjectKms, KeyErasedError } from "@cosmicdrift/kumiko-framework/crypto";
import {
  asRawClient,
  buildEntityTable,
  createEventStoreExecutor,
  deleteMany,
  type EventStoreExecutor,
  insertOne,
  table as pgTable,
  selectMany,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  type EscapeHatchUseEvent,
  EXT_USER_DATA,
  EXT_USER_DATA_ORDER,
  type Registry,
  type SessionUser,
  SYSTEM_USER_ID,
  type TenantId,
  type UserDataDeleteHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { SearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { ComplianceProfileHandlers } from "../../compliance-profiles/index.ts";
import { resolveRetentionPolicyForTenant } from "../../data-retention/index.ts";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";
import { USER_STATUS } from "../../user/index.ts";
import { createUserDataRightsFeature } from "../feature.ts";
import { UserDataRightsJobs } from "../web/constants.ts";
import { dataRightsSuite, encryptedAccounts, newTenantId } from "./data-rights-stage.ts";

const technical = { required: true, personal: false, reason: "technical_reference" } as const;

/** Rows with their creator as the owner, and the hook every host feature has for them. */
function ownedRows(
  name: string,
  access?: { readonly write: Readonly<Record<string, "all">> },
  as: (tenantId: TenantId) => SessionUser = createSystemUser,
) {
  const entity = createEntity({
    name,
    table: `read_forget_hooks_${name.replaceAll("-", "_")}`,
    fields: { text: createTextField(technical) },
    ...(access && { access }),
  });
  const table = buildEntityTable(entity);
  const executor = createEventStoreExecutor(table, entity, { entityName: name });
  const eachRowOf =
    (
      change: (
        id: string,
        ...rest: [...Parameters<UserDataDeleteHook>, SessionUser]
      ) => Promise<Parameters<typeof collectErasureFailure>[0]>,
    ): UserDataDeleteHook =>
    async (ctx, strategy) => {
      const { tenantId, userId: insertedById } = ctx;
      const failures: string[] = [];
      const rows = await ctx.db.selectMany<{ id: string }>(table, { tenantId, insertedById });
      for (const { id } of rows) {
        const outcome = await change(id, ctx, strategy, as(tenantId));
        collectErasureFailure(outcome, name, id, failures);
      }
      throwIfErasureFailed(failures);
    };
  const update = (changes: Record<string, unknown>) =>
    eachRowOf((id, { db }, _strategy, user) =>
      executor.update({ id, changes }, user, db, { skipOptimisticLock: true }),
    );
  const loseOwner = update({ insertedById: null });
  const forget = eachRowOf((id, { db }, _strategy, user) => executor.forget({ id }, user, db));
  return {
    name,
    entity,
    table,
    executor,
    redact: update({ text: "redacted" }),
    erase: ((ctx, strategy) =>
      strategy === "delete"
        ? forget(ctx, strategy)
        : loseOwner(ctx, strategy)) satisfies UserDataDeleteHook,
  };
}

const redactFirst = ownedRows("redact-first");
const eraseFirst = ownedRows("erase-first");
const invoices = ownedRows("invoice");
// A system user bypasses the write rule, so the hook acts as a member, who may not write.
const curated = ownedRows("curated", { write: { Curator: "all" } }, (tenantId) => ({
  ...userOfNewTenant(["Member"]),
  tenantId,
}));

const invoiceLines = pgTable("read_forget_hooks_invoice_lines", {
  invoiceId: uuid("invoice_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
});
const note = createEntity({
  name: "note",
  table: "read_forget_hooks_notes",
  fields: {
    authorId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
    body: createTextField({ required: true, personal: { of: "authorId" }, find: "fuzzy" }),
  },
});
const noteTable = buildEntityTable(note);
const notes = createEventStoreExecutor(noteTable, note, { entityName: "note" });
const slip = createEntity({
  name: "slip",
  table: "read_forget_hooks_slips",
  fields: {
    ownerId: createTextField({ personal: "ref" }),
    name: createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "none" }),
  },
});
const onlySystemAdmin = { access: { roles: ["SystemAdmin"] } };
let registryOfHook: Registry | undefined;

const probes = defineFeature("forget-hooks", (r) => {
  const hook = (entity: string, erase: UserDataDeleteHook, order?: number) =>
    r.applyExtension({
      name: EXT_USER_DATA,
      entity,
      export: async () => null,
      delete: erase,
      ...(order !== undefined && { order }),
    });
  for (const { entity } of [redactFirst, eraseFirst, invoices, curated]) r.entity(entity);
  r.entity(note);
  r.entity(slip);
  r.crud(slip, { write: onlySystemAdmin, read: onlySystemAdmin });

  // The same two hooks in both orders of registration; redacting finds its rows by the owner.
  hook(redactFirst.name, redactFirst.redact, EXT_USER_DATA_ORDER.REDACT_BEFORE_OWNER);
  hook(redactFirst.name, redactFirst.erase);
  hook(eraseFirst.name, eraseFirst.erase);
  hook(eraseFirst.name, eraseFirst.redact, EXT_USER_DATA_ORDER.REDACT_BEFORE_OWNER);
  hook(curated.name, curated.erase);
  hook(invoices.name, async (ctx, strategy) => {
    registryOfHook = ctx.registry;
    await invoices.erase(ctx, strategy);
  });
  hook("note", async ({ db, tenantId, userId: authorId }) => {
    for (const { id } of await db.selectMany<{ id: string }>(noteTable, { tenantId, authorId })) {
      await notes.forget({ id }, createSystemUser(tenantId), db);
    }
  });
  r.projection({
    name: "forget-hooks-invoice-lines",
    source: "invoice",
    table: invoiceLines,
    apply: {
      "invoice.created": async ({ aggregateId: invoiceId, tenantId }, tx) => {
        await insertOne(tx, invoiceLines, { invoiceId, tenantId });
      },
      "invoice.forgotten": async ({ aggregateId: invoiceId }, tx) => {
        await deleteMany(tx, invoiceLines, { invoiceId });
      },
    },
  });
});

const suite = dataRightsSuite({ features: [probes] });
const { stack, dueMember, statusOf, anonymizeOnForget, runForget } = suite;

async function create<Row extends Record<string, unknown>>(
  executor: EventStoreExecutor<Row>,
  as: SessionUser,
  row: Record<string, unknown>,
): Promise<string> {
  const tenantDb = createTenantDb({
    db: stack.db,
    tenantId: as.tenantId,
    mode: "system",
    reason: "test stores rows of any tenant",
  });
  const created = await executor.create(row, as, tenantDb);
  if (!created.isSuccess) throw new Error(`row not stored: ${created.error.code}`);
  return String(created.data.id);
}
const storedRows = async (table: Parameters<typeof selectMany>[1]) =>
  (await selectMany<Record<string, unknown>>(stack.db, table)).map(
    ({ id, text, insertedById }) => ({
      id,
      text,
      owner: insertedById,
    }),
  );
async function forgets(user: SessionUser, overrides: Parameters<typeof runForget>[0] = {}) {
  const { errors, processedUserIds } = await runForget(overrides);
  expect({ errors, processedUserIds }).toEqual({ errors: [], processedUserIds: [user.id] });
}

test.each([redactFirst, eraseFirst])("$name: redacting precedes losing the owner", async (rows) => {
  const alice = await dueMember();
  await anonymizeOnForget(alice.tenantId, rows.name);
  const id = await create(rows.executor, alice, { text: "123-45-6789" });
  expect(await storedRows(rows.table)).toEqual([{ id, text: "123-45-6789", owner: alice.id }]);
  await forgets(alice);
  expect(await storedRows(rows.table)).toEqual([{ id, text: "redacted", owner: null }]);
});

test("the search entry goes although the hook deletes the row it is found by", async () => {
  const alice = await dueMember();
  const { tenantId } = alice;
  const body = "UniquePurgeOrderingBody";
  const entityId = await create(notes, alice, { authorId: alice.id, body });
  await stack.search.index(tenantId, { entityType: "note", entityId, weight: 1, fields: { body } });
  const found = async () =>
    (await stack.search.search(tenantId, body, { filterType: "note" })).map((hit) => hit.entityId);
  expect(await found()).toEqual([entityId]);
  await forgets(alice, { searchAdapter: stack.search });
  expect(await selectMany(stack.db, noteTable)).toHaveLength(0);
  expect(await found()).toEqual([]);
});

test("a row the hook may not erase keeps the account waiting and is named", async () => {
  const alice = await dueMember();
  const id = await create(curated.executor, { ...alice, roles: ["Curator"] }, { text: "secret" });
  const { errors, processedUserIds } = await runForget();
  expect(processedUserIds).toEqual([]);
  expect(errors).toMatchObject([{ userId: alice.id, entityName: "curated" }]);
  expect(errors[0]?.message).toContain(`curated/${id}`);
  expect(errors[0]?.message).toContain("ownership_denied");
  expect(await storedRows(curated.table)).toEqual([{ id, text: "secret", owner: alice.id }]);
  expect(await statusOf(alice)).toBe(USER_STATUS.DeletionRequested);
});

describe("the retention preset of a compliance profile", () => {
  const POLICY_FOR = "data-retention:query:policy-for";
  async function adminOfHgbTenant() {
    const admin = userOfNewTenant(["TenantAdmin"]);
    const profile = { profileKey: "de-hr-dsgvo-hgb" };
    await stack.http.writeOk(ComplianceProfileHandlers.setProfile, profile, admin);
    return admin;
  }

  test("keeps the invoice without its owner; elsewhere it goes with its lines", async () => {
    const { tenantId: hgbTenant } = await adminOfHgbTenant();
    const plainTenant = newTenantId();
    const alice = await dueMember({ tenants: [hgbTenant, plainTenant] });
    const kept = await create(invoices.executor, alice, { text: "100.00" });
    const gone = await create(
      invoices.executor,
      { ...alice, tenantId: plainTenant },
      { text: "200.00" },
    );
    const lines = async () =>
      (await selectMany<{ invoiceId: string }>(stack.db, invoiceLines)).map((it) => it.invoiceId);
    expect((await lines()).sort()).toEqual([kept, gone].sort());

    await forgets(alice);
    expect(await storedRows(invoices.table)).toEqual([{ id: kept, text: "100.00", owner: null }]);
    expect(await lines()).toEqual([kept]);
    expect(registryOfHook).toBe(stack.registry);
  });

  test("is what the query and a tenant's own database report", async () => {
    const admin = await adminOfHgbTenant();
    const { tenantId } = admin;
    const preset = { source: "preset", policy: { strategy: "blockDelete" } };
    const policyFor = (as: SessionUser) =>
      stack.http.queryOk<{ source: string }>(POLICY_FOR, { entityName: "invoice" }, as);
    expect(await policyFor(admin)).toMatchObject(preset);
    expect((await policyFor(userOfNewTenant(["TenantAdmin"]))).source).not.toBe("preset");
    const resolved = await resolveRetentionPolicyForTenant({
      db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
      registry: stack.registry,
      tenantId,
      entityName: "invoice",
    });
    expect(resolved).toMatchObject(preset);
  });
});

describe("a row that got its owner later", () => {
  encryptedAccounts();
  // Before it had an owner, the row's own key encrypted it.
  async function keyAfterForgetting(options: Parameters<typeof runForget>[0]) {
    const alice = await dueMember();
    const write = (name: string, payload: object) =>
      stack.http.writeOk<{ id: string }>(
        `forget-hooks:write:slip:${name}`,
        payload,
        TestUsers.systemAdmin,
      );
    const { id } = await write("create", { name: "early" });
    await write("update", { id, version: 1, changes: { ownerId: alice.id } });
    const key = () =>
      configuredPiiSubjectKms()?.getKey(
        { kind: "record", entity: "slip", id },
        { requestId: "test" },
      );
    expect(await key()).toBeDefined();
    await forgets(alice, options);
    return key;
  }

  test("keeps the key of its time without an owner by default", async () => {
    expect(await (await keyAfterForgetting({}))()).toBeDefined();
  });
  test("loses it on request", async () => {
    const key = await keyAfterForgetting({ eraseOwnedRecordKeys: true });
    await expect(key()).rejects.toBeInstanceOf(KeyErasedError);
  });
});

describe("with encrypted personal data", () => {
  encryptedAccounts();

  test("a search entry written again before the key erase goes, also of a row no hook reaches", async () => {
    const alice = await dueMember();
    const stranger = userOfNewTenant(["Member"]);
    const { tenantId } = stranger;
    const body = "UniqueReindexedBody";
    const entityId = await create(notes, stranger, { authorId: alice.id, body });
    const { search } = stack;
    const indexNote = () =>
      search.index(tenantId, { entityType: "note", entityId, weight: 1, fields: { body } });
    let writtenAgain = false;
    const reindexed: SearchAdapter = {
      ...search,
      removeBatch: async (removedFrom, items) => {
        await search.removeBatch?.(removedFrom, items);
        if (removedFrom !== tenantId || writtenAgain) return;
        writtenAgain = true;
        await indexNote();
      },
    };
    await indexNote();
    await forgets(alice, { searchAdapter: reindexed });
    expect(writtenAgain).toBe(true);
    expect(await selectMany(stack.db, noteTable)).toHaveLength(1);
    expect(await search.search(tenantId, body, { filterType: "note" })).toEqual([]);
  });
});

describe("a hook that needs the database of every tenant", () => {
  const reason = "test: the hook wipes a table without any filter";
  /** Rows of the user's tenant and of a foreign one, wiped by a hook without a filter. */
  function wipedRowsSuite(isDeclared: boolean) {
    const wiper = defineFeature("wiper", (r) => {
      r.applyExtension({
        name: EXT_USER_DATA,
        entity: "wiped",
        export: async () => null,
        delete: async ({ db }) => {
          await asRawClient(db.unsafeRawAllTenants()).unsafe("DELETE FROM test_wiped");
        },
        ...(isDeclared && { escapeHatch: { reason } }),
      });
    });
    const wiped = dataRightsSuite({ features: [wiper] });
    const sql = (text: string, values: readonly string[] = []) =>
      asRawClient(wiped.stack.db).unsafe(text, [...values]);
    beforeAll(() => sql("CREATE TABLE test_wiped (tenant_id UUID NOT NULL)"));
    return {
      ...wiped,
      rowsLeft: async () => (await sql("SELECT tenant_id FROM test_wiped")).length,
      async dueMemberWithRows() {
        const alice = await wiped.dueMember();
        const tenants = [alice.tenantId, newTenantId()];
        await sql("INSERT INTO test_wiped (tenant_id) VALUES ($1), ($2)", tenants);
        return alice;
      },
    };
  }

  describe("with a declared reason", () => {
    const { runForget, runRegisteredJob, rowsLeft, dueMemberWithRows } = wipedRowsSuite(true);

    test("gets it unfiltered", async () => {
      const alice = await dueMemberWithRows();
      expect(await rowsLeft()).toBe(2);
      expect(await runForget()).toMatchObject({ errors: [], processedUserIds: [alice.id] });
      expect(await rowsLeft()).toBe(0);
    });

    test("is recorded by the registered job with its reason and the job's user", async () => {
      const { tenantId } = await dueMemberWithRows();
      const uses: EscapeHatchUseEvent[] = [];
      await runRegisteredJob(UserDataRightsJobs.runForgetCleanup, {
        _escapeHatchAuditSink: async (use) => void uses.push(use),
      });
      expect(uses.filter((use) => use.reason === reason)).toEqual([
        {
          reason,
          handler: "userData:wiped",
          kind: "unsafe-raw",
          tenantId,
          actor: SYSTEM_USER_ID,
        },
      ]);
    });
  });

  describe("without a reason", () => {
    const { runForget, rowsLeft, dueMemberWithRows } = wipedRowsSuite(false);

    test("is refused: every row stays and the account keeps waiting", async () => {
      const { id: userId } = await dueMemberWithRows();
      const { errors, processedUserIds } = await runForget();
      expect(processedUserIds).toEqual([]);
      expect(errors).toMatchObject([{ entityName: "wiped", userId }]);
      expect(errors[0]?.message).toContain("escapeHatch");
      expect(await rowsLeft()).toBe(2);
    });
  });
});

test("the framework owns the hooks; the feature declares what else it needs", () => {
  const { name, requires, usedApis, registrarExtensions } = createUserDataRightsFeature();
  expect(stack.registry.getExtension(EXT_USER_DATA)).toBeDefined();
  expect(registrarExtensions[EXT_USER_DATA]).toBeUndefined();
  expect(name).toBe("user-data-rights");
  expect([...requires]).toEqual(
    expect.arrayContaining(["user", "data-retention", "compliance-profiles"]),
  );
  expect([...usedApis]).toEqual(
    expect.arrayContaining(["compliance.forTenant", "retention.policyFor"]),
  );
});
