// Named domain events (r.defineEvent, not created/updated/restored/
// deleted/forgotten) on an entity with searchable fields must still reach
// the search index. The event payload only carries the named event's own
// field slice, so the consumer reads the live projection row instead.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  expectSuccess,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { configurePiiSubjectKms, InMemoryKmsAdapter, isPiiCiphertext } from "../../crypto/index.ts";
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
      // The row gets a value distinct from the event payload (the table is write-locked to the
      // executor, hence raw SQL), proving the search consumer reads the row, not the payload.
      await asRawClient(ctx.db.unsafeRawAllTenants()).unsafe(
        `UPDATE read_named_search_notes SET label = $1 WHERE id = $2`,
        [ROW_LABEL, id],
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
      // Raw update (not the executor) so only the named-event path can see this value.
      await asRawClient(ctx.db.unsafeRawAllTenants()).unsafe(
        `UPDATE read_named_search_ext_only SET marker = $1 WHERE id = $2`,
        [EXT_ROW_MARKER, event.payload.id],
      );
      return okId(event.payload.id);
    },
    ...rawUpdate,
  });
});

const admin = TestUsers.admin;

const noteExecutor = () =>
  createEventStoreExecutor(noteTable, noteEntity, {
    entityName: "note",
    searchAdapter: stack.search,
  });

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
    features: [namedSearchFeature],
    searchConfig: { tenantId: admin.tenantId, searchableFields: fields, rankingFields: fields },
  };
});

const index = () => stack.eventDispatcher?.runOnce();

async function hitIds(term: string, filterType: string): Promise<string[]> {
  const hits = await stack.search.search(admin.tenantId, term, { filterType });
  return hits.map((hit) => String(hit.entityId));
}

const poke = (name: string, id: string) =>
  stack.http.writeOk(`named-search:write:${name}:poke`, { id }, admin);
const relabel = (id: string, label: string) =>
  stack.http.writeOk("named-search:write:note:relabel", { id, label }, admin);

async function createNote(label: string): Promise<string> {
  const created = await noteExecutor().create({ label }, admin, tenantDb());
  expectSuccess(created);
  return String(created.data.id);
}

beforeEach(() => {
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterEach(async () => {
  resetPiiSubjectKmsForTests();
  await resetEventStore(stack, [
    "read_named_search_notes",
    "read_named_search_secrets",
    "read_named_search_ext_only",
    "read_named_search_vaults",
  ]);
});

describe("search consumer: named domain events", () => {
  test("named event on a searchable entity indexes from the projection row, not the payload", async () => {
    const id = await createNote("original-label");
    await index();
    expect(await hitIds("original-label", "note")).toContain(id);

    await relabel(id, "payload-label-should-not-be-indexed");
    await index();

    expect(await hitIds("payload-label-should-not-be-indexed", "note")).toEqual([]);
    expect(await hitIds(ROW_LABEL, "note")).toContain(id);
  });

  test("named event on an entity without searchable fields triggers no query and no index", async () => {
    // Ghost has no DDL table: a consumer querying it anyway would fail in runOnce().
    await poke("ghost", crypto.randomUUID());
    const result = await index();
    expect(result?.byConsumer[SEARCH_CONSUMER_NAME]?.failed).toBe(0);

    expect(await hitIds("poked", "ghost")).toEqual([]);
  });

  test("named event on a subject-encrypted searchable field indexes the decrypted value, never ciphertext", async () => {
    const plain = "NamedEventSecretLabel";
    const secrets = createEventStoreExecutor(secretTable, secretEntity, { entityName: "secret" });
    const created = await secrets.create({ label: plain }, admin, tenantDb());
    expectSuccess(created);
    const id = String(created.data.id);

    const rows = await asRawClient(stack.db).unsafe<{ label: unknown }>(
      `SELECT label FROM read_named_search_secrets WHERE id = $1`,
      [id],
    );
    expect(isPiiCiphertext(rows[0]?.label)).toBe(true);

    await poke("secret", id);
    await index();

    expect(await hitIds(plain, "secret")).toContain(id);
  });

  test("named event on an extension-only entity (no searchable stem fields) indexes the extension field from the row", async () => {
    const extOnly = createEventStoreExecutor(extOnlyTable, extOnlyEntity, {
      entityName: "ext-only",
    });
    const created = await extOnly.create({ marker: "ext-created-marker" }, admin, tenantDb());
    expectSuccess(created);
    const id = String(created.data.id);
    await index();

    await poke("ext-only", id);
    await index();

    expect(await hitIds(EXT_ROW_MARKER, "ext-only")).toContain(id);
  });

  test("named event never hands sensitive row fields to a search payload extension", async () => {
    const vaults = createEventStoreExecutor(vaultTable, vaultEntity, { entityName: "vault" });
    const row = { title: "vault-title", apiToken: "tok-123" };
    const created = await vaults.create(row, admin, tenantDb());
    expectSuccess(created);
    const id = String(created.data.id);

    await poke("vault", id);
    await index();

    expect(await hitIds("title", "vault")).toContain(id);
    expect(await hitIds("apiToken", "vault")).toEqual([]);
  });

  test("named event with no live projection row removes the index entry", async () => {
    const id = await createNote("vanishing-label");
    await index();
    expect(await hitIds("vanishing-label", "note")).toContain(id);

    // A row that is simply gone, unlike the deleted/forgotten verbs in the regression test below.
    await asRawClient(stack.db).unsafe(`DELETE FROM read_named_search_notes WHERE id = $1`, [id]);

    await relabel(id, "irrelevant");
    await index();

    expect(await hitIds("vanishing-label", "note")).not.toContain(id);
  });

  test("named event on a soft-deleted entity does not resurrect the index entry", async () => {
    const id = await createNote("soft-deleted-label");
    await index();
    expect(await hitIds("soft-deleted-label", "note")).toContain(id);

    expectSuccess(await noteExecutor().delete({ id }, admin, tenantDb()));
    await index();

    // The row still exists (isDeleted: true); a fetch without that filter would re-index it.
    await relabel(id, "irrelevant");
    await index();

    expect(await hitIds(ROW_LABEL, "note")).not.toContain(id);
  });

  test("created/updated/restored/deleted/forgotten still index/remove as before (regression)", async () => {
    const id = await createNote("crud-created");
    await index();
    expect(await hitIds("crud-created", "note")).toContain(id);

    const change = { id, changes: { label: "crud-updated" } };
    const skipLock = { skipOptimisticLock: true };
    const updated = await noteExecutor().update(change, admin, tenantDb(), skipLock);
    expectSuccess(updated);
    await index();
    expect(await hitIds("crud-updated", "note")).toContain(id);

    expectSuccess(await noteExecutor().delete({ id }, admin, tenantDb()));
    await index();
    expect(await hitIds("crud-updated", "note")).not.toContain(id);

    expectSuccess(await noteExecutor().restore({ id }, admin, tenantDb()));
    await index();
    expect(await hitIds("crud-updated", "note")).toContain(id);

    expectSuccess(await noteExecutor().forget({ id }, admin, tenantDb()));
    await index();
    expect(await hitIds("crud-updated", "note")).not.toContain(id);
  });
});

describe("search consumer: update on a soft-deleted row", () => {
  test("an includeDeleted update does not put the deleted row back into the index", async () => {
    const executor = noteExecutor();
    const id = await createNote("before-delete");
    expectSuccess(await executor.delete({ id }, admin, tenantDb()));
    await index();

    const change = { id, version: 2, changes: { label: "moved-while-deleted" } };
    const includeDeleted = { includeDeleted: true };
    const moved = await executor.update(change, admin, tenantDb(), includeDeleted);
    expectSuccess(moved);
    await index();

    expect(await hitIds("moved-while-deleted", "note")).toEqual([]);
  });
});
