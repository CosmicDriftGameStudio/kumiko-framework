// Deleted files for good: the soft-delete cleanup after 30 days, for files and for the records that
// hold them, and purgeFileRef at once. Original, derivatives and row go together, and what cannot
// be deleted stays for the next run.

import { describe, expect, test } from "bun:test";
import {
  runJob,
  updateRowViaEventStore,
  userOfNewTenant,
  writtenAt,
} from "@cosmicdrift/kumiko-testing/helpers";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createFileField,
  createSystemUser,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { SOFT_DELETE_CLEANUP_JOB } from "../../engine/soft-delete-cleanup.ts";
import { getFileRefExecutor } from "../create-file-ref.ts";
import { createFileContext, deriveKey } from "../index.ts";
import { purgeExpiredFileRefsWithBytes } from "../purge-expired-file-ref-bytes.ts";
import { type PurgeFileRefOutcome, purgeFileRef } from "../purge-file-ref.ts";
import { findImplicitEntityTable } from "../record-write-check.ts";
import { FILE_REF_ENTITY_NAME } from "../types.ts";
import {
  filesStage,
  NONEXISTENT_ID,
  pngBytes,
  pngFile,
  requiredText,
  storageWithOutages,
  tenantsWithJobs,
} from "./files-stage.ts";

const docEntity = createEntity({
  name: "holder-doc",
  table: "file_purge_docs",
  softDelete: true,
  fields: { label: requiredText, cover: createFileField() },
});
const docTable = buildEntityTable(docEntity);
const COVER = { entityType: "holder-doc", fieldName: "cover" };

const { undeletable, provider } = storageWithOutages();
const { jobs, userOf } = tenantsWithJobs();
const files = filesStage({
  features: [
    defineFeature("holders", (r) => {
      const access = { roles: ["Admin"] };
      r.crud(docEntity, { write: { access }, read: { access } });
    }),
  ],
  provider,
  jobs,
});
const docs = files.records("holders", "holder-doc");

const daysAgo = (days: number) => Temporal.Now.instant().subtract({ hours: days * 24 });
const cleanUp = () => runJob(files.stack, SOFT_DELETE_CLEANUP_JOB);

type UploadedFile = { id: string; storageKey: string; derivativeKey: string };

async function uploadWithDerivative(
  user: SessionUser,
  fields?: Record<string, string>,
): Promise<UploadedFile> {
  const { id, storageKey } = await files.uploaded(user, pngFile(), fields);
  const derivativeKey = deriveKey(storageKey, `thumb-${"a".repeat(16)}`);
  await files.storage.write(derivativeKey, pngBytes(), "image/png");
  return { id, storageKey, derivativeKey };
}

async function deleteFile(user: SessionUser, { id }: UploadedFile): Promise<void> {
  expect((await files.request(user, id, { method: "DELETE" })).status).toBe(200);
}

const deletedFile = (user: SessionUser, days: number) =>
  writtenAt(daysAgo(days), async () => {
    const file = await uploadWithDerivative(user);
    await deleteFile(user, file);
    return file;
  });

/** What is left of a file: its row and its two objects in storage. */
async function remains({ id, storageKey, derivativeKey }: UploadedFile) {
  const row = await files.fileRow(id);
  const keys = files.storage.keys();
  return {
    row: row && (row.isDeleted ? "deleted" : "active"),
    original: keys.includes(storageKey),
    derivative: keys.includes(derivativeKey),
  };
}
const UNTOUCHED = { row: "active", original: true, derivative: true };
const DELETED = { row: "deleted", original: true, derivative: true };
const GONE = { row: undefined, original: false, derivative: false };

describe("the soft-delete cleanup of files", () => {
  test("removes a file 30 days after its deletion, not before", async () => {
    const user = userOf();
    const expired = await deletedFile(user, 31);
    const recent = await deletedFile(user, 29);
    const active = await writtenAt(daysAgo(31), () => uploadWithDerivative(user));
    expect(await remains(expired)).toEqual(DELETED);

    await cleanUp();

    expect(await remains(expired)).toEqual(GONE);
    expect(await remains(recent)).toEqual(DELETED);
    expect(await remains(active)).toEqual(UNTOUCHED);
  });

  test("keeps a file the storage could not delete for the next run", async () => {
    const user = userOf();
    const broken = await deletedFile(user, 400);
    const healthy = await deletedFile(user, 400);
    undeletable.add(broken.storageKey);

    await cleanUp();
    expect(await remains(broken)).toMatchObject({ row: "deleted", original: true });
    expect(await remains(healthy)).toEqual(GONE);

    undeletable.delete(broken.storageKey);
    await cleanUp();
    expect(await remains(broken)).toEqual(GONE);
  });

  test("a full page of files that keep failing does not hide the files behind it", async () => {
    const user = userOfNewTenant();
    const { tenantId } = user;
    const failing = [
      await deletedFile(user, 410),
      await deletedFile(user, 409),
      await deletedFile(user, 408),
    ];
    const behind = await deletedFile(user, 400);
    for (const { storageKey } of failing) undeletable.add(storageKey);

    const table = findImplicitEntityTable(files.stack.registry, FILE_REF_ENTITY_NAME);
    if (!table) throw new Error("the fileRef table is not registered");
    const db = createTenantDb({ db: files.stack.db, tenantId });
    const expiredBefore = daysAgo(30);
    await purgeExpiredFileRefsWithBytes({
      db,
      forgetRow: async (id) => {
        const forgotten = await getFileRefExecutor().forget({ id }, createSystemUser(tenantId), db);
        if (!forgotten.isSuccess) throw new Error(forgotten.error.message);
      },
      table,
      where: { isDeleted: true, deletedAt: { lt: expiredBefore }, tenantId },
      expiredBefore,
      files: createFileContext(async () => provider(files.storage), tenantId),
      log: undefined,
      isHeld: async () => false,
      pageSize: 2,
    });

    expect(await remains(behind)).toEqual(GONE);
    for (const file of failing) {
      expect(await remains(file)).toMatchObject({ row: "deleted", original: true });
    }
  });
});

describe("the soft-delete cleanup of a record with a file", () => {
  // Events of one stream must ascend in time: upload, create, change, then delete.
  async function docWithFile(user: SessionUser) {
    const file = await writtenAt(daysAgo(52), () => uploadWithDerivative(user, COVER));
    const values = { label: "Holder", cover: file.id };
    const docId = await writtenAt(daysAgo(50), () => docs.create(user, values));
    return { file, docId };
  }
  const deleteDoc = (user: SessionUser, id: string, days: number) =>
    writtenAt(daysAgo(days), () =>
      files.stack.http.writeOk("holders:write:holder-doc:delete", { id }, user),
    );
  const docIds = async ({ tenantId }: SessionUser) => {
    const rows = await selectMany<{ id: string }>(files.stack.db, docTable, { tenantId });
    return rows.map(({ id }) => id);
  };

  test("removes both 30 days after the record's deletion, not before", async () => {
    const user = userOf();
    const expired = await docWithFile(user);
    const recent = await docWithFile(user);
    await deleteDoc(user, expired.docId, 31);
    await deleteDoc(user, recent.docId, 29);

    await cleanUp();

    expect(await docIds(user)).toEqual([recent.docId]);
    expect(await remains(expired.file)).toEqual(GONE);
    expect(await remains(recent.file)).toEqual(UNTOUCHED);
  });

  test("keeps both when the storage cannot delete the file", async () => {
    const user = userOf();
    const { file, docId } = await docWithFile(user);
    await deleteDoc(user, docId, 31);
    undeletable.add(file.storageKey);

    await cleanUp();

    expect(await docIds(user)).toEqual([docId]);
    expect(await remains(file)).toMatchObject({ row: expect.any(String), original: true });
  });

  test("hands the file to another deleted record that still holds it", async () => {
    const user = userOf();
    const { file, docId: expiredId } = await docWithFile(user);
    const remainingId = await writtenAt(daysAgo(50), () => docs.create(user, { label: "Second" }));
    await writtenAt(daysAgo(45), () =>
      updateRowViaEventStore(
        files.stack.db,
        { table: docTable, entity: docEntity, entityName: docEntity.name },
        { id: remainingId },
        { cover: file.id },
        { tenantId: user.tenantId },
      ),
    );
    await deleteDoc(user, expiredId, 31);
    await deleteDoc(user, remainingId, 1);

    await cleanUp();

    expect(await docIds(user)).toEqual([remainingId]);
    expect(await remains(file)).toEqual(UNTOUCHED);
    expect(await files.fileRow(file.id)).toMatchObject({ ...COVER, entityId: remainingId });
  });
});

describe("purgeFileRef", () => {
  const contextOf = ({ tenantId }: SessionUser) => ({
    db: createTenantDb({ db: files.stack.db, tenantId }),
    user: createSystemUser(tenantId),
    files: createFileContext(async () => provider(files.storage), tenantId),
  });
  const LEFT_TO_CLEANUP: PurgeFileRefOutcome = {
    kind: "left-to-cleanup",
    bytesDeleted: false,
    rowSoftDeleted: true,
  };

  test("removes a file at once, whether it was deleted before or not", async () => {
    const user = userOfNewTenant();
    const active = await uploadWithDerivative(user);
    const deleted = await uploadWithDerivative(user);
    const other = await uploadWithDerivative(user);
    await deleteFile(user, deleted);

    for (const file of [active, deleted]) {
      expect(await purgeFileRef(contextOf(user), file.id)).toEqual({ kind: "purged" });
      expect(await remains(file)).toEqual(GONE);
    }
    expect(await remains(other)).toEqual(UNTOUCHED);
  });

  test("leaves the file of another entity or tenant alone", async () => {
    const user = userOfNewTenant();
    const file = await uploadWithDerivative(user);

    const otherEntity = { entityType: "some-other-entity" };
    const elsewhere = await purgeFileRef(contextOf(user), file.id, otherEntity);
    expect(elsewhere).toEqual({ kind: "bound-elsewhere" });
    const foreign = await purgeFileRef(contextOf(userOfNewTenant()), file.id);
    expect(foreign).toEqual({ kind: "not-found" });

    expect(await remains(file)).toEqual(UNTOUCHED);
  });

  test("answers not-found for an unknown id", async () => {
    const outcome = await purgeFileRef(contextOf(userOfNewTenant()), NONEXISTENT_ID);
    expect(outcome).toEqual({ kind: "not-found" });
  });

  test("leaves the file to the cleanup when its bytes cannot be deleted", async () => {
    const user = userOfNewTenant();
    const withoutStorage = await uploadWithDerivative(user);
    const failing = await uploadWithDerivative(user);
    undeletable.add(failing.storageKey);

    const noFiles = { ...contextOf(user), files: undefined };
    expect(await purgeFileRef(noFiles, withoutStorage.id)).toEqual(LEFT_TO_CLEANUP);
    expect(await remains(withoutStorage)).toEqual(DELETED);
    expect(await purgeFileRef(contextOf(user), failing.id)).toEqual(LEFT_TO_CLEANUP);
    expect(await remains(failing)).toMatchObject({ row: "deleted", original: true });
  });
});
