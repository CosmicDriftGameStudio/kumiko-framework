import { describe, expect, test } from "bun:test";
import {
  deleteRows,
  expectSuccess,
  subjectKeysForEachTest,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { isPiiCiphertext } from "../../crypto/index.ts";
import { asRawClient, createEventStoreExecutor } from "../../db/index.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  type EntityDefinition,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { SEARCH_CONSUMER_NAME } from "../search-consumer.ts";
import { entityWriter, pipelineStage, plainText } from "./pipeline-stage.ts";

const text = { personal: false, reason: "test_fixture", required: true } as const;
const searchable = createTextField({ ...text, searchable: true });
const entityOf = <const F extends EntityDefinition["fields"]>(name: string, fields: F) =>
  createEntity({ name, table: `read_search_${name.toLowerCase().replace("-", "_")}s`, fields });

const noteEntity = createEntity({
  name: "note",
  table: "read_search_notes",
  fields: { label: searchable },
  softDelete: true,
});
// find: "fuzzy" makes it searchable, but the read row holds ciphertext.
const secretEntity = entityOf("secret", {
  label: createTextField({ required: true, maxLength: 100, personal: "self", find: "fuzzy" }),
});
const ghostEntity = entityOf("ghost", { note: plainText });
// No searchable field of its own: only an extension feeds the index, as with custom fields.
const extOnlyEntity = entityOf("ext-only", { marker: plainText });
// An extension that echoes the keys of the state must never see the sensitive column.
const vaultEntity = entityOf("vault", {
  title: plainText,
  apiToken: createTextField({
    personal: "self",
    find: "secret",
    sensitive: true,
    required: true,
    maxLength: 100,
  }),
});
const memoFields = { label: searchable, status: plainText };
const memoEntity = entityOf("memo", memoFields);
const memoExtEntity = entityOf("memoExt", memoFields);

const searchFeature = defineFeature("search-probe", (r) => {
  for (const entity of [noteEntity, ghostEntity, secretEntity, memoEntity]) r.entity(entity);
  r.searchPayloadExtension(r.entity(extOnlyEntity), ({ state }) => ({
    extIndexed: state["marker"],
  }));
  r.searchPayloadExtension(r.entity(vaultEntity), ({ state }) => ({
    stateKeys: Object.keys(state).join(" "),
  }));
  r.searchPayloadExtension(r.entity(memoExtEntity), ({ state }) => ({
    extIndexed: state["label"],
  }));
});

const { admin } = TestUsers;
// The in-memory adapter only searches configured fields; `extIndexed` is not a stem field.
const indexedFields = ["label", "extIndexed", "stateKeys"];
const stage = pipelineStage({
  features: [searchFeature],
  events: { touched: z.object({ label: z.string() }) },
  systemHooks: ["search"],
  searchConfig: {
    tenantId: admin.tenantId,
    searchableFields: indexedFields,
    rankingFields: indexedFields,
  },
});
const { stack } = stage;
subjectKeysForEachTest();

const notes = entityWriter(stack, noteEntity);
const noteExecutor = createEventStoreExecutor(notes.table, noteEntity, { entityName: "note" });
const adminDb = () => createTenantDb({ db: stack.db, tenantId: admin.tenantId });
const rowOnly = { projectionOnly: "test: a row value the named event does not carry" };

const index = () => stage.dispatcher.runOnce();
async function hits(term: string, filterType = "note"): Promise<string[]> {
  const found = await stack.search.search(admin.tenantId, term, { filterType });
  return found.map((hit) => String(hit.entityId));
}

/** A named event on an existing aggregate; its payload never belongs in the index. */
async function touch(aggregateType: string, aggregateId: string) {
  await stage.inHandler((ctx) =>
    ctx.events.unsafeAppend({
      aggregateId,
      blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
      aggregateType,
      type: "stage:event:touched",
      payload: { label: "from-the-payload" },
    }),
  );
  return index();
}

async function indexedNote(label: string): Promise<string> {
  const id = await notes.create({ label });
  await index();
  expect(await hits(label)).toEqual([id]);
  return id;
}

describe("a named domain event", () => {
  test("indexes the row, not the event's payload", async () => {
    const id = await indexedNote("original-label");
    await updateRows(stack.db, notes.table, { label: "from-the-row" }, { id }, rowOnly);
    await touch("note", id);

    expect(await hits("from-the-payload")).toEqual([]);
    expect(await hits("from-the-row")).toEqual([id]);
  });

  test("on an entity without searchable fields indexes nothing", async () => {
    const id = await entityWriter(stack, ghostEntity).create({ note: "ghost-note" });
    const pass = await touch("ghost", id);
    expect(pass.byConsumer[SEARCH_CONSUMER_NAME]).toMatchObject({ failed: 0 });
    for (const term of ["from-the-payload", "ghost-note"]) {
      expect(await hits(term, "ghost")).toEqual([]);
    }
  });

  test("on a subject-encrypted field indexes the decrypted value", async () => {
    const plain = "NamedEventSecretLabel";
    const id = await entityWriter(stack, secretEntity).create({ label: plain });
    const [row] = await asRawClient(stack.db).unsafe<{ label: unknown }>(
      `SELECT label FROM ${String(secretEntity.table)} WHERE id = $1`,
      [id],
    );
    expect(isPiiCiphertext(row?.label)).toBe(true);

    await touch("secret", id);
    expect(await hits(plain, "secret")).toEqual([id]);
  });

  test("on an extension-only entity indexes the extension's field from the row", async () => {
    const extOnly = entityWriter(stack, extOnlyEntity);
    const id = await extOnly.create({ marker: "created-marker" });
    await index();
    await updateRows(stack.db, extOnly.table, { marker: "from-the-row" }, { id }, rowOnly);
    await touch("ext-only", id);
    expect(await hits("from-the-row", "ext-only")).toEqual([id]);
  });

  test("never hands sensitive row fields to a search payload extension", async () => {
    const vaults = entityWriter(stack, vaultEntity);
    const id = await vaults.create({ title: "vault-title", apiToken: "tok-123" });
    await touch("vault", id);
    expect(await hits("title", "vault")).toEqual([id]);
    expect(await hits("apiToken", "vault")).toEqual([]);
  });

  test("whose row is gone removes the index entry", async () => {
    const id = await indexedNote("vanishing-label");
    await deleteRows(stack.db, notes.table, { id }, rowOnly);
    await touch("note", id);
    expect(await hits("vanishing-label")).toEqual([]);
  });

  test("on a soft-deleted row does not put it back into the index", async () => {
    const id = await indexedNote("soft-deleted-label");
    await notes.delete(id);
    await index();
    // The row still exists (isDeleted: true); a fetch without that filter would index it again.
    await touch("note", id);
    expect(await hits("soft-deleted-label")).toEqual([]);
  });
});

test("create, update and restore index the row, delete and forget remove it", async () => {
  const id = await indexedNote("crud-created");
  const updatedHits = async () => {
    await index();
    return hits("crud-updated");
  };

  await notes.update(id, { label: "crud-updated" });
  expect(await updatedHits()).toEqual([id]);
  await notes.delete(id);
  expect(await updatedHits()).toEqual([]);
  await notes.restore(id);
  expect(await updatedHits()).toEqual([id]);
  expectSuccess(await noteExecutor.forget({ id }, admin, adminDb()));
  expect(await updatedHits()).toEqual([]);
});

test("an includeDeleted update does not put the deleted row back into the index", async () => {
  const id = await notes.create({ label: "before-delete" });
  await notes.delete(id);
  await index();

  const change = { id, version: 2, changes: { label: "moved-while-deleted" } };
  const options = { includeDeleted: true };
  expectSuccess(await noteExecutor.update(change, admin, adminDb(), options));
  await index();
  expect(await hits("moved-while-deleted")).toEqual([]);
});

describe("an update that changes no searchable field", () => {
  // Once the entry is removed by hand, a hit proves that the document was rebuilt.
  async function closedAfterEntryRemoved(entity: EntityDefinition, label: string) {
    const entityType = String(entity.name);
    const memos = entityWriter(stack, entity);
    const id = await memos.create({ label, status: "open" });
    await index();
    expect(await hits(label, entityType)).toEqual([id]);
    await stack.search.remove(admin.tenantId, entityType, id);
    expect(await hits(label, entityType)).toEqual([]);

    await memos.update(id, { status: "closed" });
    await index();
    return { id, memos };
  }

  test("leaves the index alone; a change of a searchable one rebuilds the entry", async () => {
    const { id, memos } = await closedAfterEntryRemoved(memoEntity, "alpha-memo");
    expect(await hits("alpha-memo", "memo")).toEqual([]);

    await memos.update(id, { label: "beta-memo" });
    await index();
    expect(await hits("beta-memo", "memo")).toEqual([id]);
  });

  // The extension may read anything.
  test("still rebuilds the entry of an entity with a search payload extension", async () => {
    const { id } = await closedAfterEntryRemoved(memoExtEntity, "gamma-memo");
    expect(await hits("gamma-memo", "memoExt")).toEqual([id]);
  });
});
