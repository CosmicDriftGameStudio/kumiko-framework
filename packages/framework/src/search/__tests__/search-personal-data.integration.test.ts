// Personal searchable fields: ciphertext in events and tables, plaintext only in the search index,
// and gone from there once the subject is erased.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  resetPiiSubjectKmsForTests,
  seedRows,
  setupTestStackForSuite,
  updateRows,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  type SubjectId,
  subjectIdToKey,
} from "../../crypto/index.ts";
import { entityStore, written } from "../../db/__tests__/db-stage.ts";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import type { ReferenceFieldDef } from "../../engine/types/index.ts";
import { generateId } from "../../utils/index.ts";
import { reindexEntity, type SearchAdapter } from "../index.ts";
import { purgeSearchDocumentsForSubject } from "../purge-subject.ts";
import { hitIds, searchableText } from "./search-stage.ts";

// personal "self": the subject is the entity id. find "fuzzy": searchable.
const personalLabel = createTextField({
  required: true,
  maxLength: 100,
  personal: "self",
  find: "fuzzy",
});
const contactEntity = createEntity({
  name: "contact",
  table: "read_search_pii_contacts",
  fields: { label: personalLabel, note: searchableText },
});
// whenAbsent "self" with a uuid (reference) owner column: only ownerless rows are record-keyed.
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
const personalFeature = defineFeature("search-pii", (r) => {
  r.entity(contactEntity);
  r.entity(slipEntity);
});

const stack = setupTestStackForSuite(() => ({ features: [personalFeature] }));
const contacts = entityStore(stack, contactEntity);
const slips = entityStore(stack, slipEntity);

// One key store for the file: the consumer reads the events of all tests.
const kms = new InMemoryKmsAdapter();
beforeAll(() => configurePiiSubjectKms(kms));
afterAll(() => resetPiiSubjectKmsForTests());

const subjectOf = (id: unknown): SubjectId => ({ kind: "user", userId: String(id) });
const hits = (user: SessionUser, term: string, filterType = "contact") =>
  hitIds(stack.search, user.tenantId, term, { filterType });

/** A contact "<name> person" next to a "Bystander person" that has to stay findable. */
async function addContacts(name: string) {
  const user = userOfNewTenant();
  const id = await contacts.add({ label: `${name} person`, note: "n" }, user);
  const bystander = await contacts.add({ label: "Bystander person", note: "n" }, user);
  return { user, id, bystander };
}

async function addIndexedContacts(name: string) {
  const added = await addContacts(name);
  await stack.eventDispatcher?.runOnce();
  expect(await hits(added.user, name)).toEqual([added.id]);
  return added;
}

function purge(
  subject: SubjectId,
  { features = stack.registry.features, search = stack.search } = {},
) {
  const key = subjectIdToKey(subject);
  return purgeSearchDocumentsForSubject(stack.db, features, search, key, subject);
}

/** What the anonymize step of a forget run leaves in the table. */
const anonymize = ({ table }: typeof contacts | typeof slips, id: unknown) =>
  updateRows(stack.db, table, { label: "[[erased]]" }, { id }, { projectionOnly: "anonymized" });

describe("search consumer and purge", () => {
  test("create indexes plaintext; the event stays ciphertext; an erase purges search", async () => {
    const { user, id, bystander } = await addIndexedContacts("Forgotten");
    const [created] = await contacts.events({ aggregateId: id, type: "contact.created" });
    expect(isPiiCiphertext(created?.payload["label"])).toBe(true);

    await kms.eraseKey(subjectOf(id));
    await purge(subjectOf(id));

    expect(await hits(user, "person")).toEqual([bystander]);
  });

  test("a change to a searchable field of an erased subject removes the row from the index", async () => {
    const { user, id, bystander } = await addIndexedContacts("Edited");
    await kms.eraseKey(subjectOf(id));

    const edit = { id, changes: { note: "y" } };
    await written(contacts.as(user).update(edit, { skipOptimisticLock: true }));
    await stack.eventDispatcher?.runOnce();

    expect(await hits(user, "person")).toEqual([bystander]);
    expect(await hits(user, "[[erased]]")).toEqual([]);
  });

  test("purge finds rows after anonymize rewrote the ciphertext", async () => {
    const { user, id, bystander } = await addIndexedContacts("Anonymized");
    await anonymize(contacts, id);

    await purge(subjectOf(id));

    expect(await hits(user, "person")).toEqual([bystander]);
  });

  test("purge pages through more matching rows than one batch holds", async () => {
    const { id } = await addContacts("Copied");
    const [original] = await contacts.rows({ id });
    const copies = Array.from({ length: 1100 }, () => ({ ...original, id: generateId() }));
    await seedRows(stack.db, contacts.table, copies, { projectionOnly: "more than a batch" });
    const removed: string[] = [];
    const search: SearchAdapter = {
      ...stack.search,
      removeBatch: async (_tenantId, items) => {
        removed.push(...items.map(({ entityId }) => String(entityId)));
      },
    };

    await purge(subjectOf(id), { search });

    expect(removed.toSorted()).toEqual([String(id), ...copies.map((copy) => copy.id)].toSorted());
  });

  test("purge skips an entity whose table was never created", async () => {
    const { user, id, bystander } = await addIndexedContacts("Tableless");
    await kms.eraseKey(subjectOf(id));
    const ghostEntity = createEntity({
      name: "ghost",
      table: "read_search_pii_ghosts_missing",
      fields: { label: personalLabel },
    });
    const { features } = createRegistry([
      defineFeature("search-pii-ghost", (r) => {
        r.entity(ghostEntity);
      }),
      personalFeature,
    ]);

    await expect(purge(subjectOf(id), { features })).resolves.toBeUndefined();

    expect(await hits(user, "person")).toEqual([bystander]);
  });

  test('a record purge removes the ownerless whenAbsent "self" row and keeps an owned row with the same label', async () => {
    const user = userOfNewTenant();
    const ownerless = await slips.add({ label: "Same slip" }, user);
    const owned = await slips.add({ label: "Same slip", ownerId: generateId() }, user);
    await stack.eventDispatcher?.runOnce();
    expect((await hits(user, "slip", "slip")).toSorted()).toEqual([ownerless, owned].toSorted());
    // Without ciphertext only the ownership path can still find the row.
    await anonymize(slips, ownerless);
    await anonymize(slips, owned);

    await purge({ kind: "record", entity: "slip", id: String(ownerless) });

    expect(await hits(user, "slip", "slip")).toEqual([owned]);
  });
});

describe("reindexEntity", () => {
  const reindex = ({ tenantId }: SessionUser, afterBatchRead?: () => Promise<void>) =>
    reindexEntity(stack.db, stack.registry, stack.search, "contact", tenantId, { afterBatchRead });

  test("decrypts personal fields: a backfilled row is found by its plaintext", async () => {
    const { user, id, bystander } = await addContacts("Backfilled");
    const [row] = await contacts.rows({ id });
    expect(isPiiCiphertext(row?.["label"])).toBe(true);
    expect(await hits(user, "person")).toEqual([]);

    const result = await reindex(user);

    expect(result).toMatchObject({ indexedRows: 2, failures: [] });
    expect(await hits(user, "backfilled")).toEqual([id]);
    expect(await hits(user, "bystander")).toEqual([bystander]);
  });

  test("does not bring back a row whose subject key was erased before", async () => {
    const { user, id, bystander } = await addContacts("Shredded");
    await kms.eraseKey(subjectOf(id));

    const result = await reindex(user);

    expect(result.failures).toEqual([]);
    expect(await hits(user, "person")).toEqual([bystander]);
  });

  test("a subject erased between the batch read and the write leaves nothing in the index", async () => {
    const { user, id, bystander } = await addContacts("Raced");

    const result = await reindex(user, async () => {
      await kms.eraseKey(subjectOf(id));
    });

    expect(result.failures).toEqual([]);
    expect(await hits(user, "person")).toEqual([bystander]);
  });
});
