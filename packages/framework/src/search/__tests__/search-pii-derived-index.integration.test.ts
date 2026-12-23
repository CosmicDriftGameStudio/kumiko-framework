// Subject-annotated searchable fields: ciphertext in events,
// plaintext in derived search index, purged on subject erase.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  subjectIdToKey,
} from "../../crypto/index.ts";
import { asRawClient, buildEntityTable, createEventStoreExecutor } from "../../db/index.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
} from "../../engine/index.ts";
import type { ReferenceFieldDef } from "../../engine/types/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { purgeSearchDocumentsForSubject } from "../purge-subject.ts";

const contactEntity = createEntity({
  name: "contact",
  table: "read_search_pii_contacts",
  fields: {
    // personal: "self" → subject = entity id. find: "fuzzy" → searchable via derived index.
    label: createTextField({ required: true, maxLength: 100, personal: "self", find: "fuzzy" }),
    note: createTextField({
      personal: false,
      reason: "test_fixture",
      required: true,
      maxLength: 100,
      searchable: true,
    }),
  },
});

const contactTable = buildEntityTable(contactEntity);

const contactFeature = defineFeature("search-pii-probe", (r) => {
  r.entity(contactEntity);
});

// whenAbsent: "self" with a uuid (reference) owner column: only ownerless rows are record-keyed.
const ownerReference: ReferenceFieldDef = { type: "reference", entity: "user" };
const slipEntity = createEntity({
  name: "slip",
  table: "read_search_pii_slips",
  fields: {
    ownerId: ownerReference,
    label: createTextField({
      maxLength: 100,
      personal: { of: "ownerId", whenAbsent: "self" },
      find: "fuzzy",
    }),
  },
});
const slipTable = buildEntityTable(slipEntity);
const slipFeature = defineFeature("search-pii-slip", (r) => {
  r.entity(slipEntity);
});

const ghostSearchEntity = createEntity({
  name: "ghost",
  table: "read_search_pii_ghosts_missing",
  fields: {
    label: createTextField({ required: true, maxLength: 100, personal: "self", find: "fuzzy" }),
  },
});
const ghostSearchFeature = defineFeature("search-pii-ghost", (r) => {
  r.entity(ghostSearchEntity);
});

let kms: InMemoryKmsAdapter;
const admin = TestUsers.admin;

const stack = setupTestStackForSuite(() => ({ features: [contactFeature, slipFeature] }));

beforeEach(() => {
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

function executor() {
  return createEventStoreExecutor(contactTable, contactEntity, {
    entityName: "contact",
    searchAdapter: stack.search,
  });
}

function tenantDb() {
  return createTenantDb({
    db: stack.db,
    tenantId: admin.tenantId,
    mode: "system",
    reason: "test reads derived search rows across tenants",
  });
}

async function createContact(label: string, note: string): Promise<string> {
  const created = await executor().create({ label, note }, admin, tenantDb());
  if (!created.isSuccess) throw new Error("create failed");
  return String(created.data.id);
}

async function isFound(term: string, id: string, filterType = "contact"): Promise<boolean> {
  const hits = await stack.search.search(admin.tenantId, term, { filterType });
  return hits.some((h) => String(h.entityId) === id);
}

function purge(
  subject: Parameters<typeof subjectIdToKey>[0],
  features = stack.registry.features,
  search = stack.search,
) {
  return purgeSearchDocumentsForSubject(
    stack.db,
    features,
    search,
    subjectIdToKey(subject),
    subject,
  );
}

describe("searchable PII derived index", () => {
  test("create indexes plaintext; event payload stays ciphertext; erase purges search", async () => {
    const plain = "UniqueSearchPiiLabel1610";
    const id = await createContact(plain, "public-note");

    const events = await asRawClient(stack.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE aggregate_id = $1 AND type = 'contact.created' LIMIT 1`,
      [id],
    );
    const payload = (events as { payload: Record<string, unknown> }[])[0]?.payload;
    expect(isPiiCiphertext(payload?.["label"])).toBe(true);
    expect(payload?.["label"]).not.toBe(plain);

    await stack.eventDispatcher?.runOnce();

    expect(await isFound(plain, id)).toBe(true);

    // pii: true → subject key is the entity id itself.
    const subject = { kind: "user" as const, userId: id };
    await kms.eraseKey(subject);
    await purge(subject);

    expect(await isFound(plain, id)).toBe(false);
  });

  test("consumer treats erased decrypt as remove (no sentinel index)", async () => {
    const plain = "SentinelRebuildLabel1610";
    const id = await createContact(plain, "x");

    await stack.eventDispatcher?.runOnce();
    expect(await isFound(plain, id)).toBe(true);

    await kms.eraseKey({ kind: "user", userId: id });
    // Force re-index path by updating a non-PII field — consumer decrypts
    // label → [[erased]] → remove.
    const updated = await executor().update({ id, changes: { note: "y" } }, admin, tenantDb(), {
      skipOptimisticLock: true,
    });
    if (!updated.isSuccess) throw new Error("update failed");
    await stack.eventDispatcher?.runOnce();

    expect(await isFound(plain, id)).toBe(false);
  });
  test("purge finds rows after anonymize rewrote ciphertext", async () => {
    const plain = "AnonymizedStillPurge1610";
    const id = await createContact(plain, "n");
    await stack.eventDispatcher?.runOnce();
    expect(await isFound(plain, id)).toBe(true);

    // Simulate forget-cleanup anonymize: overwrite searchable PII with plaintext.
    await asRawClient(stack.db).unsafe(
      `UPDATE read_search_pii_contacts SET label = $1 WHERE id = $2`,
      ["[[erased]]", id],
    );

    const subject = { kind: "user" as const, userId: id };
    await purge(subject);

    expect(await isFound(plain, id)).toBe(false);
  });

  test("purgeSearchDocumentsForSubject pages through more matching rows than one batch holds", async () => {
    const seedId = await createContact("MultiPagePurge1610", "n");
    const client = asRawClient(stack.db);
    const columns = await client.unsafe<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'read_search_pii_contacts' AND column_name <> 'id'`,
    );
    const columnList = columns.map((c) => `"${c.column_name}"`).join(", ");
    const copies = 1100;
    await client.unsafe(
      `INSERT INTO read_search_pii_contacts ("id", ${columnList})
         SELECT gen_random_uuid(), ${columnList} FROM read_search_pii_contacts, generate_series(1, ${copies})
         WHERE "id" = $1`,
      [seedId],
    );

    const removed: string[] = [];
    const recordingAdapter = Object.assign(Object.create(stack.search), {
      removeBatch: async (_tenantId: string, items: readonly { entityId: string }[]) => {
        for (const item of items) removed.push(String(item.entityId));
      },
    });
    const subject = { kind: "user" as const, userId: seedId };
    await purge(subject, stack.registry.features, recordingAdapter);

    expect(removed).toHaveLength(copies + 1);
    expect(new Set(removed).size).toBe(copies + 1);
  });

  test("purgeSearchDocumentsForSubject skips missing projection tables", async () => {
    const plain = "MissingTableStillPurges1610";
    const id = await createContact(plain, "n");
    await stack.eventDispatcher?.runOnce();
    expect(await isFound(plain, id)).toBe(true);

    const subject = { kind: "user" as const, userId: id };
    await kms.eraseKey(subject);
    // Ghost searchable entity never got DDL — must not abort the purge.
    const registry = createRegistry([contactFeature, ghostSearchFeature]);
    await expect(purge(subject, registry.features)).resolves.toBeUndefined();

    expect(await isFound(plain, id)).toBe(false);
  });

  test('record purge removes the ownerless whenAbsent "self" row and keeps an owned row with the same label', async () => {
    const plain = "OwnerlessSelfPurge3811";
    const slipExecutor = createEventStoreExecutor(slipTable, slipEntity, {
      entityName: "slip",
      searchAdapter: stack.search,
    });
    const ownerless = await slipExecutor.create({ label: plain }, admin, tenantDb());
    const owned = await slipExecutor.create(
      { label: plain, ownerId: generateId() },
      admin,
      tenantDb(),
    );
    if (!ownerless.isSuccess || !owned.isSuccess) throw new Error("create failed");
    const ownerlessId = String(ownerless.data.id);
    const ownedId = String(owned.data.id);
    await stack.eventDispatcher?.runOnce();

    // Anonymize rewrote the ciphertext, so only the ownership path can still find the row.
    await asRawClient(stack.db).unsafe(`UPDATE read_search_pii_slips SET label = $1`, [
      "[[erased]]",
    ]);

    const subject = { kind: "record" as const, entity: "slip", id: ownerlessId };
    await purge(subject);

    expect(await isFound(plain, ownerlessId, "slip")).toBe(false);
    expect(await isFound(plain, ownedId, "slip")).toBe(true);
  });
});
