// Which files go together with a draft, when its user abandons it and when the cleanup job deletes
// it. Only files uploaded for the draft itself may go: `values` is free JSON of the client, and a
// draft that edits an existing entity names files this entity still needs.

import { describe, expect, test } from "bun:test";
import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  createInMemoryFileProvider,
  FILE_REF_ENTITY_NAME,
  fileRefEntity,
  fileRefsTable,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import {
  colleagueOf,
  createTenantDb,
  runJob,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import { CLEANUP_JOB, daysAgo, formDraftStage, newOwner } from "./form-draft-stage.ts";

const stores = new Map<TenantId, InMemoryFileProvider>();
/** Every tenant has a store of its own. */
function storeOf(tenantId: TenantId): InMemoryFileProvider {
  const store = stores.get(tenantId) ?? createInMemoryFileProvider();
  stores.set(tenantId, store);
  return store;
}

const { stack, save, discard, storedKeys } = formDraftStage({
  jobs: { consumerLane: "worker" },
  files: { storageProvider: createInMemoryFileProvider() },
  extraContext: { _fileProviderResolver: async (tenantId: TenantId) => storeOf(tenantId) },
});
const cleanUp = () => runJob(stack, CLEANUP_JOB);

const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: FILE_REF_ENTITY_NAME,
});
const pointerTo = (storageKey: string) => ({
  id: "file-1",
  storageKey,
  fileName: "photo.jpg",
  mimeType: "image/jpeg",
  size: 3,
});

/** Bytes in the store of the tenant, without a file record. */
async function bytes({ tenantId }: SessionUser, name: string): Promise<string> {
  const storageKey = `${tenantId}/vehicle/${name}.jpg`;
  await storeOf(tenantId).write(storageKey, new Uint8Array([1, 2, 3]), "image/jpeg");
  return storageKey;
}

/** Bytes and a file record of the uploader, as an upload leaves them. */
async function upload(uploader: SessionUser, name: string, entityId?: string): Promise<string> {
  const storageKey = await bytes(uploader, name);
  const { id: _unused, ...file } = pointerTo(storageKey);
  const db = createTenantDb({ db: stack.db, tenantId: uploader.tenantId });
  const created = await fileRefExecutor.create({ ...file, entityId }, uploader, db);
  if (!created.isSuccess) throw new Error(`upload failed: ${created.error.code}`);
  return storageKey;
}

const recordsOf = (storageKey: string) => selectMany(stack.db, fileRefsTable, { storageKey });

describe.each([
  [
    "abandoning a draft with releaseFiles",
    async (user: SessionUser, draftKey: string) => {
      expect(await discard(user, draftKey, true)).toEqual({ discarded: true });
    },
  ],
  ["the cleanup job", cleanUp],
])("%s", (_how, removeDraft) => {
  const EDITING = "wizard:car-1";
  // Mints its key on the first step, which may already have uploaded a file.
  const CREATING = "wizard:new:abc-123";

  test.each([
    ["uploaded while editing", EDITING, 42],
    ["uploaded for a new entity, before the first save", CREATING, 60],
  ])("deletes every file %s, with its record", async (_case, draftKey, uploadedDaysAgo) => {
    const owner = newOwner();
    await daysAgo(45, () => save(owner, draftKey));
    const [cover, ...gallery] = await daysAgo(uploadedDaysAgo, () =>
      Promise.all(["cover", "a", "b"].map((name) => upload(owner, name))),
    );
    if (!cover) throw new Error("no cover");
    const records = (await Promise.all([cover, ...gallery].map(recordsOf))).flat();
    expect(records).toHaveLength(3);
    const values = { photo: pointerTo(cover), photos: gallery.map(pointerTo) };
    await daysAgo(40, () => save(owner, draftKey, values));
    expect(storeOf(owner.tenantId).keys()).toHaveLength(3);

    await removeDraft(owner, draftKey);

    expect(await storedKeys(owner)).toEqual([]);
    expect(storeOf(owner.tenantId).keys()).toEqual([]);
    for (const { id } of records) {
      expect(await selectMany(stack.db, fileRefsTable, { id })).toEqual([]);
      const events = await storedEvents(stack.db, { aggregateId: id });
      expect(events.map(({ type }) => type)).toEqual(["fileRef.created", "fileRef.forgotten"]);
    }
  });

  test.each([
    [
      "the entity had before the draft",
      EDITING,
      (owner: SessionUser) => daysAgo(60, () => upload(owner, "prefilled")),
      1,
    ],
    [
      "already bound to a saved entity",
      CREATING,
      (owner: SessionUser) => upload(owner, "bound", crypto.randomUUID()),
      1,
    ],
    ["without a record", CREATING, (owner: SessionUser) => bytes(owner, "forged"), 0],
    [
      "a colleague uploaded",
      CREATING,
      (owner: SessionUser) => upload(colleagueOf(owner), "colleague"),
      1,
    ],
  ])("keeps a file %s and deletes the draft's own", async (_case, draftKey, foreign, records) => {
    const owner = newOwner();
    await daysAgo(45, () => save(owner, draftKey));
    const kept = await daysAgo(42, () => foreign(owner));
    const own = await daysAgo(42, () => upload(owner, "own"));
    const values = { photo: pointerTo(kept), another: pointerTo(own) };
    await daysAgo(40, () => save(owner, draftKey, values));

    await removeDraft(owner, draftKey);

    expect(await storedKeys(owner)).toEqual([]);
    expect(storeOf(owner.tenantId).keys()).toEqual([kept]);
    expect(await recordsOf(kept)).toHaveLength(records);
  });

  test("deletes a draft without files", async () => {
    const owner = newOwner();
    await daysAgo(40, () => save(owner, EDITING, { note: "no photos here" }));
    await removeDraft(owner, EDITING);
    expect(await storedKeys(owner)).toEqual([]);
  });
});

test("discarding after a submit keeps the files, which the entity now needs", async () => {
  const owner = newOwner();
  const photo = await upload(owner, "photo");
  await save(owner, "wizard:new:submitted", { photo: pointerTo(photo) });

  expect(await discard(owner, "wizard:new:submitted")).toEqual({ discarded: true });
  expect(await storedKeys(owner)).toEqual([]);
  expect(storeOf(owner.tenantId).keys()).toEqual([photo]);
});

test("discarding a draft that was never saved deletes no file", async () => {
  const owner = newOwner();
  const photo = await bytes(owner, "untouched");
  expect(await discard(owner, "wizard:never-saved", true)).toEqual({ discarded: false });
  expect(storeOf(owner.tenantId).keys()).toEqual([photo]);
});

test("the cleanup job deletes from the store of the draft's own tenant only", async () => {
  const [first, second] = [newOwner(), newOwner()];
  const photos = [await upload(first, "photo"), await upload(second, "photo")] as const;
  await daysAgo(31, () => save(first, "wizard:new:a", { photo: pointerTo(photos[0]) }));
  await daysAgo(31, () => save(second, "wizard:new:b", { photo: pointerTo(photos[1]) }));
  // Each key exists in both stores, so a delete that goes to the wrong tenant shows.
  await storeOf(first.tenantId).write(photos[1], new Uint8Array([1]), "image/jpeg");
  await storeOf(second.tenantId).write(photos[0], new Uint8Array([1]), "image/jpeg");

  await cleanUp();

  expect(storeOf(first.tenantId).keys()).toEqual([photos[1]]);
  expect(storeOf(second.tenantId).keys()).toEqual([photos[0]]);
});

test("the cleanup job deletes files one at a time, those of the oldest draft first", async () => {
  const owner = newOwner();
  const uploaded: string[] = [];
  for (const age of [31, 45, 38]) {
    const photo = await upload(owner, `photo-${age}`);
    uploaded.push(photo);
    await daysAgo(age, () => save(owner, `wizard:new:${age}`, { photo: pointerTo(photo) }));
  }
  const store = storeOf(owner.tenantId);
  const steps: string[] = [];
  const slowStore: InMemoryFileProvider = {
    ...store,
    async delete(key) {
      steps.push(`start ${key}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
      await store.delete(key);
      steps.push(`end ${key}`);
    },
  };
  stores.set(owner.tenantId, slowStore);

  await cleanUp();

  const [newest, oldest, middle] = uploaded;
  const inOrder = [oldest, middle, newest].flatMap((key) => [`start ${key}`, `end ${key}`]);
  expect(steps).toEqual(inOrder);
});
