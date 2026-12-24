// Personal searchable fields: ciphertext in events and tables, plaintext only in the search index,
// and gone from there once the subject is erased.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  resetPiiSubjectKmsForTests,
  seedRows,
  setupTestStackForSuite,
  updateRows,
  userOfNewTenant,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  type SubjectId,
  subjectIdToKey,
} from "../../crypto/index.ts";
import { entityStore, written } from "../../db/__tests__/db-stage.ts";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import { runInNewTransaction } from "../../db/query.ts";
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
import {
  purgeSearchDocumentsAfterConsumerTurn,
  purgeSearchDocumentsForSubject,
} from "../purge-subject.ts";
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
  /** Resolves once a transaction waits for the search consumer's row that another one holds. */
  const consumerRowWait = () =>
    waitFor(async () => {
      const waiting = await executeRawQuery(
        stack.db,
        `SELECT pid FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND query LIKE '%kumiko_event_consumers%'`,
      );
      return waiting.length > 0;
    });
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

  test("does not bring back a row whose subject key was erased before, and removes what is left of it", async () => {
    const { user, id, bystander } = await addIndexedContacts("Shredded");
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

  test("a row anonymized while its batch was read keeps the document of its new text", async () => {
    const { user, id, bystander } = await addContacts("Renamed");
    await kms.eraseKey(subjectOf(id));
    const document = { entityType: "contact", entityId: id, weight: 1 };

    await reindex(user, async () => {
      await updateRows(
        stack.db,
        contacts.table,
        { label: "Anonymous person", version: 2 },
        { id },
        { projectionOnly: "anonymized" },
      );
      await stack.search.index(user.tenantId, {
        ...document,
        fields: { label: "Anonymous person" },
      });
    });

    expect((await hits(user, "person")).toSorted()).toEqual([id, bystander].toSorted());
  });

  test("a row whose key cannot be read again leaves the index and is named", async () => {
    const { user, id, bystander } = await addContacts("Unreadable");
    class UnreachableKms extends InMemoryKmsAdapter {
      override async getKey(): Promise<never> {
        throw new Error("kms is down");
      }
    }
    try {
      const { failures } = await reindex(user, async () => {
        configurePiiSubjectKms(new UnreachableKms());
      });
      expect(failures.map((failure) => failure.entityId).toSorted()).toEqual(
        [id, bystander].toSorted(),
      );
    } finally {
      configurePiiSubjectKms(kms);
    }
    expect(await hits(user, "person")).toEqual([]);
  });

  test("a write between the purge of a running erasure and its key erase leaves nothing in the index", async () => {
    const { user, id, bystander } = await addContacts("Between");
    const purged = Promise.withResolvers<void>();
    const canErase = Promise.withResolvers<void>();
    const erasure = runInNewTransaction(stack.db, async (tx) => {
      const { features } = stack.registry;
      const subject = subjectOf(id);
      const key = subjectIdToKey(subject);
      await purgeSearchDocumentsAfterConsumerTurn(tx, features, stack.search, key, subject);
      purged.resolve();
      await canErase.promise;
      await kms.eraseKey(subject);
    });
    await Promise.race([purged.promise, erasure]);

    const run = reindex(user);
    try {
      await Promise.race([run, consumerRowWait()]);
      expect(await hits(user, "between")).toEqual([id]);
    } finally {
      canErase.resolve();
      await erasure;
    }

    expect((await run).failures).toEqual([]);
    expect(await hits(user, "person")).toEqual([bystander]);
  });
});
