import { beforeEach, describe, expect, test } from "bun:test";
import {
  deleteRows,
  expectSuccess,
  setupTestStackForSuite,
  subjectKeysForEachTest,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { isPiiCiphertext } from "../../crypto/index.ts";
import { asRawClient, buildEntityTable, createEventStoreExecutor } from "../../db/index.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { SEARCH_CONSUMER_NAME } from "../search-consumer.ts";

const text = { personal: false, reason: "test_fixture", required: true } as const;

const noteEntity = createEntity({
  name: "note",
  table: "read_named_search_notes",
  fields: { label: createTextField({ ...text, maxLength: 100, searchable: true }) },
  softDelete: true,
});
const noteTable = buildEntityTable(noteEntity);

// personal: "self" + find: "fuzzy" → searchable, but the read row holds ciphertext.
const secretEntity = createEntity({
  name: "secret",
  table: "read_named_search_secrets",
  fields: {
    label: createTextField({ required: true, maxLength: 100, personal: "self", find: "fuzzy" }),
  },
});
const secretTable = buildEntityTable(secretEntity);

// No DDL table — proves the searchable-fields gate runs before any query, not after a failed one.
const ghostEntity = createEntity({
  name: "ghost",
  table: "read_named_search_ghosts",
  fields: { note: createTextField({ ...text, maxLength: 50 }) },
});

// No searchable stem field: only a searchPayloadExtension feeds the index (customFields-only case).
const extOnlyEntity = createEntity({
  name: "ext-only",
  table: "read_named_search_ext_only",
  fields: { marker: createTextField({ ...text, maxLength: 100 }) },
});
const extOnlyTable = buildEntityTable(extOnlyEntity);
const EXT_ROW_MARKER = "ext-row-projection-marker";

// Holds a sensitive column; a generic extension that echoes the state's keys must never see it.
const vaultEntity = createEntity({
  name: "vault",
  table: "read_named_search_vaults",
  fields: {
    title: createTextField({ ...text, maxLength: 100 }),
    apiToken: createTextField({
      personal: "self",
      find: "secret",
      sensitive: true,
      required: true,
      maxLength: 100,
    }),
  },
});
const vaultTable = buildEntityTable(vaultEntity);

const ROW_LABEL = "row-projection-value";

const independentFact = (aggregateType: string, aggregateId: string, type: string) => ({
  aggregateId,
  blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
  aggregateType,
  type,
});
const byAdmin = { access: { roles: ["Admin"] } };
const rowOnly = { projectionOnly: "test: a row value the named event does not carry" };
const rawUpdate = {
  ...byAdmin,
  escapeHatch: { reason: "test: raw row update bypassing the executor", grants: ["unsafeRaw"] },
} as const;
const idPayload = z.object({ id: z.uuid() });
const okId = (id: string) => ({ isSuccess: true as const, data: { id } });

const namedSearchFeature = defineFeature("named-search", (r) => {
  r.entity(noteEntity);
  r.entity(ghostEntity);
  r.entity(secretEntity);
  const extOnly = r.entity(extOnlyEntity);
  r.searchPayloadExtension(extOnly, ({ state }) => ({ extIndexed: state["marker"] }));

  const relabeled = r.defineEvent("relabeled", z.object({ label: z.string() }), {
    piiFields: "none",
  });
  const vault = r.entity(vaultEntity);
  r.searchPayloadExtension(vault, ({ state }) => ({ stateKeys: Object.keys(state).join(" ") }));

  const poked = r.defineEvent("poked", z.object({}), { piiFields: "none" });

  for (const aggregate of ["vault", "secret", "ghost"]) {
    r.writeHandler({
      name: `${aggregate}:poke`,
      schema: idPayload,
      handler: async (event, ctx) => {
        const fact = independentFact(aggregate, event.payload.id, poked.name);
        await ctx.events.unsafeAppend({ ...fact, payload: {} });
        return okId(event.payload.id);
      },
      ...byAdmin,
    });
  }

  r.writeHandler({
    name: "note:relabel",
    schema: z.object({ id: z.uuid(), label: z.string() }),
    handler: async (event, ctx) => {
      const { id, label } = event.payload;
      const fact = independentFact("note", id, relabeled.name);
      await ctx.events.unsafeAppend({ ...fact, payload: { label } });
      // A value distinct from the event payload proves the consumer reads the row.
      await updateRows(
        ctx.db.unsafeRawAllTenants(),
        noteTable,
        { label: ROW_LABEL },
        { id },
        rowOnly,
      );
      return okId(id);
    },
    ...rawUpdate,
  });

  r.writeHandler({
    name: "ext-only:poke",
    schema: idPayload,
    handler: async (event, ctx) => {
      const fact = independentFact("ext-only", event.payload.id, poked.name);
      await ctx.events.unsafeAppend({ ...fact, payload: {} });
      const { id } = event.payload;
      const db = ctx.db.unsafeRawAllTenants();
      await updateRows(db, extOnlyTable, { marker: EXT_ROW_MARKER }, { id }, rowOnly);
      return okId(event.payload.id);
    },
    ...rawUpdate,
  });
});

// `memo-ext` has a search payload extension, `memo` has none.
const memoFields = {
  label: createTextField({ ...text, maxLength: 100, searchable: true }),
  status: createTextField({ ...text, required: false, maxLength: 50 }),
};
const memoEntity = createEntity({ name: "memo", table: "read_memos", fields: memoFields });
const memoExtEntity = createEntity({
  name: "memoExt",
  table: "read_memo_exts",
  fields: memoFields,
});
const memoTable = buildEntityTable(memoEntity);
const memoExtTable = buildEntityTable(memoExtEntity);

const relevanceFeature = defineFeature("update-relevance", (r) => {
  const crud = { write: byAdmin, read: byAdmin, verbs: { restore: false } };
  r.crud(memoEntity, crud);
  r.crud(memoExtEntity, { ...crud, registerEntity: false });
  r.searchPayloadExtension(r.entity(memoExtEntity), ({ state }) => ({
    extIndexed: state["label"],
  }));
});

const admin = TestUsers.admin;

const tenantDb = () =>
  createTenantDb({
    db: stack.db,
    tenantId: admin.tenantId,
    mode: "system",
    reason: "test reads search rows across tenants",
  });

const stack = setupTestStackForSuite(() => {
  // The in-memory adapter only searches configured fields; `extIndexed` is not a stem field.
  const fields = ["label", "extIndexed", "stateKeys"];
  return {
    features: [namedSearchFeature, relevanceFeature],
    searchConfig: { tenantId: admin.tenantId, searchableFields: fields, rankingFields: fields },
  };
});

const index = () => stack.eventDispatcher?.runOnce();
const notes = () =>
  createEventStoreExecutor(noteTable, noteEntity, {
    entityName: "note",
    searchAdapter: stack.search,
  });

async function hitIds(term: string, filterType: string): Promise<string[]> {
  const hits = await stack.search.search(admin.tenantId, term, { filterType });
  return hits.map((hit) => String(hit.entityId));
}

const poke = (name: string, id: string) =>
  stack.http.writeOk(`named-search:write:${name}:poke`, { id }, admin);
const relabel = (id: string, label: string) =>
  stack.http.writeOk("named-search:write:note:relabel", { id, label }, admin);

type Creator = Pick<ReturnType<typeof notes>, "create">;
async function createWith(executor: Creator, row: Record<string, unknown>): Promise<string> {
  const created = await executor.create(row, admin, tenantDb());
  expectSuccess(created);
  return String(created.data.id);
}
async function indexedNote(label: string): Promise<string> {
  const id = await createWith(notes(), { label });
  await index();
  expect(await hitIds(label, "note")).toContain(id);
  return id;
}

subjectKeysForEachTest();
beforeEach(() =>
  resetEventStore(stack, [
    noteTable,
    secretTable,
    extOnlyTable,
    vaultTable,
    memoTable,
    memoExtTable,
  ]),
);

describe("a named domain event", () => {
  test("indexes the projection row, not the event's payload", async () => {
    const id = await indexedNote("original-label");
    await relabel(id, "payload-label-should-not-be-indexed");
    await index();

    expect(await hitIds("payload-label-should-not-be-indexed", "note")).toEqual([]);
    expect(await hitIds(ROW_LABEL, "note")).toContain(id);
  });

  test("on an entity without searchable fields triggers no query and no index", async () => {
    // Ghost has no DDL table: a consumer querying it anyway would fail in runOnce().
    await poke("ghost", crypto.randomUUID());
    const result = await index();
    expect(result?.byConsumer[SEARCH_CONSUMER_NAME]?.failed).toBe(0);
    expect(await hitIds("poked", "ghost")).toEqual([]);
  });

  test("on a subject-encrypted field indexes the decrypted value, never ciphertext", async () => {
    const plain = "NamedEventSecretLabel";
    const secrets = createEventStoreExecutor(secretTable, secretEntity, { entityName: "secret" });
    const id = await createWith(secrets, { label: plain });
    const [row] = await asRawClient(stack.db).unsafe<{ label: unknown }>(
      `SELECT label FROM read_named_search_secrets WHERE id = $1`,
      [id],
    );
    expect(isPiiCiphertext(row?.label)).toBe(true);

    await poke("secret", id);
    await index();
    expect(await hitIds(plain, "secret")).toContain(id);
  });

  test("on an extension-only entity indexes the extension's field from the row", async () => {
    const entityName = "ext-only";
    const extOnly = createEventStoreExecutor(extOnlyTable, extOnlyEntity, { entityName });
    const id = await createWith(extOnly, { marker: "ext-created-marker" });
    await index();

    await poke(entityName, id);
    await index();
    expect(await hitIds(EXT_ROW_MARKER, entityName)).toContain(id);
  });

  test("never hands sensitive row fields to a search payload extension", async () => {
    const vaults = createEventStoreExecutor(vaultTable, vaultEntity, { entityName: "vault" });
    const id = await createWith(vaults, { title: "vault-title", apiToken: "tok-123" });

    await poke("vault", id);
    await index();
    expect(await hitIds("title", "vault")).toContain(id);
    expect(await hitIds("apiToken", "vault")).toEqual([]);
  });

  test("whose projection row is gone removes the index entry", async () => {
    const id = await indexedNote("vanishing-label");
    await deleteRows(stack.db, noteTable, { id }, rowOnly);

    await relabel(id, "irrelevant");
    await index();
    expect(await hitIds("vanishing-label", "note")).not.toContain(id);
  });

  test("on a soft-deleted row does not put it back into the index", async () => {
    const id = await indexedNote("soft-deleted-label");
    expectSuccess(await notes().delete({ id }, admin, tenantDb()));
    await index();

    // The row still exists (isDeleted: true); a fetch without that filter would re-index it.
    await relabel(id, "irrelevant");
    await index();
    expect(await hitIds(ROW_LABEL, "note")).not.toContain(id);
  });
});

test("create, update and restore index the row, delete and forget remove it", async () => {
  const id = await indexedNote("crud-created");
  const updatedHits = async () => {
    await index();
    return hitIds("crud-updated", "note");
  };

  const change = { id, changes: { label: "crud-updated" } };
  expectSuccess(await notes().update(change, admin, tenantDb(), { skipOptimisticLock: true }));
  expect(await updatedHits()).toContain(id);
  expectSuccess(await notes().delete({ id }, admin, tenantDb()));
  expect(await updatedHits()).not.toContain(id);
  expectSuccess(await notes().restore({ id }, admin, tenantDb()));
  expect(await updatedHits()).toContain(id);
  expectSuccess(await notes().forget({ id }, admin, tenantDb()));
  expect(await updatedHits()).not.toContain(id);
});

test("an includeDeleted update does not put the deleted row back into the index", async () => {
  const id = await createWith(notes(), { label: "before-delete" });
  expectSuccess(await notes().delete({ id }, admin, tenantDb()));
  await index();

  const change = { id, version: 2, changes: { label: "moved-while-deleted" } };
  expectSuccess(await notes().update(change, admin, tenantDb(), { includeDeleted: true }));
  await index();
  expect(await hitIds("moved-while-deleted", "note")).toEqual([]);
});

describe("an update that changes no searchable field", () => {
  type Written = { id: string; data: { version: number } };
  const write = (command: string, payload: Record<string, unknown>) =>
    stack.http.writeOk<Written>(`update-relevance:write:${command}`, payload, admin);

  // Once the entry is removed by hand, a hit proves that the document was rebuilt.
  async function closedAfterEntryRemoved(command: string, entityType: string, label: string) {
    const { id, data } = await write(`${command}:create`, { label, status: "open" });
    await index();
    expect(await hitIds(label, entityType)).toContain(id);
    await stack.search.remove(admin.tenantId, entityType, id);
    expect(await hitIds(label, entityType)).toEqual([]);

    const closed = { id, version: data.version, changes: { status: "closed" } };
    const updated = await write(`${command}:update`, closed);
    await index();
    return { id, version: updated.data.version };
  }

  test("leaves the index alone; a change of a searchable one rebuilds the entry", async () => {
    const memo = await closedAfterEntryRemoved("memo", "memo", "alpha-memo");
    expect(await hitIds("alpha-memo", "memo")).toEqual([]);

    await write("memo:update", { ...memo, changes: { label: "beta-memo" } });
    await index();
    expect(await hitIds("beta-memo", "memo")).toContain(memo.id);
  });

  // The extension may read anything.
  test("still rebuilds the entry of an entity with a search payload extension", async () => {
    const { id } = await closedAfterEntryRemoved("memo-ext", "memoExt", "gamma-memo");
    expect(await hitIds("gamma-memo", "memoExt")).toContain(id);
  });
});
