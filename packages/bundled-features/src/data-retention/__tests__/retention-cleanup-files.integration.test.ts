import { describe, expect, test } from "bun:test";
import {
  createEntity,
  createFilesField,
  createImageField,
  defineEntityDetailHandler,
  defineEntityRestoreHandler,
  defineFeature,
  type EntityDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFileContext,
  createInMemoryFileProvider,
  deriveKey,
  type FileStorageProvider,
  fileRefEntity,
} from "@cosmicdrift/kumiko-framework/files";
import { type Logger, setProcessLogger } from "@cosmicdrift/kumiko-framework/logging";
import { colleagueOf } from "@cosmicdrift/kumiko-testing/helpers";
import {
  anonymized,
  businessText,
  EXPIRED,
  FRESH,
  keptFor30Days,
  retentionSuite,
  skipsOf,
} from "./retention-stage.ts";

const label = businessText();
const cover = createImageField();
const docEntity = keptFor30Days("c8-doc", "hardDelete", {
  label,
  cover,
  attachments: createFilesField(),
});
const softDocEntity = keptFor30Days(
  "c8-soft-doc",
  "softDelete",
  { label, cover },
  { softDelete: true },
);
const anonDocEntity = keptFor30Days("c8-anon-doc", "anonymize", {
  label: anonymized(label),
  cover,
});
const holderEntity = createEntity({
  name: "c8-other-doc",
  table: "read_c8_other_doc",
  fields: { label, cover },
});
// Rejects the .jpg of the tests, so rebinding a file onto it throws.
const strictHolderEntity = createEntity({
  name: "c8-strict-doc",
  table: "read_c8_strict_doc",
  fields: { label, cover: createImageField({ accept: ["png"] }) },
});

const provider = createInMemoryFileProvider();
const { stack, as } = retentionSuite({
  files: { storageProvider: provider },
  features: [
    defineFeature("c8-fixtures", (r) => {
      for (const entity of [docEntity, anonDocEntity, holderEntity, strictHolderEntity]) {
        r.entity(entity);
      }
      r.entity(softDocEntity);
      const readers = { access: { roles: ["Reader"] } };
      r.writeHandler(defineEntityRestoreHandler(softDocEntity.name, softDocEntity, readers));
      r.queryHandler(defineEntityDetailHandler(softDocEntity.name, softDocEntity, readers));
    }),
  ],
});

type StoredFile = { readonly key: string; readonly fileRefId: string };
const BYTES = new Uint8Array([1, 2, 3]);

const storedIn = (storage: FileStorageProvider = provider) => ({
  files: createFileContext(() => Promise.resolve(storage)),
});
const failingList = (message: string) =>
  storedIn({
    ...provider,
    list: async () => {
      throw new Error(message);
    },
  });
const failingDelete = (keys: readonly string[]) =>
  storedIn({
    ...provider,
    delete: async (key) => {
      if (keys.includes(key)) throw new Error("boom");
      return provider.delete(key);
    },
  });

function tenantWithFiles() {
  const tenant = as();
  const { user, seed, update, rows } = tenant;

  /** A stored file, bound to `field` of the row or to nothing. */
  async function seedFile(name: string, owner?: [EntityDefinition, string, field: string]) {
    const key = `${user.tenantId}/${name}`;
    await provider.write(key, BYTES, "application/octet-stream");
    const fileRefId = await seed(fileRefEntity, {
      storageKey: key,
      fileName: "f.bin",
      mimeType: "application/octet-stream",
      size: BYTES.length,
      entityType: owner?.[0].name ?? null,
      entityId: owner?.[1] ?? null,
      fieldName: owner?.[2] ?? null,
    });
    return { key, fileRefId };
  }

  return {
    ...tenant,
    seedFile,
    /** An expired row whose cover is a file bound to that very row. */
    async seedOwner(name: string, entity: EntityDefinition = docEntity, ageDays = EXPIRED) {
      const rowId = await seed(entity, { label: name }, ageDays);
      const file = await seedFile(`${name}/cover/orig.jpg`, [entity, rowId, "cover"]);
      await update(entity, rowId, { cover: file.fileRefId });
      return { rowId, ...file };
    },
    /** A fresh row whose cover is a file bound elsewhere. */
    async seedHolder(name: string, entity: EntityDefinition, { fileRefId }: StoredFile) {
      const rowId = await seed(entity, { label: name }, FRESH);
      await update(entity, rowId, { cover: fileRefId });
      return rowId;
    },
    async expectFile({ key, fileRefId }: StoredFile, exists: boolean) {
      const refs = await rows(fileRefEntity, { id: fileRefId });
      expect([await provider.exists(key), refs.length]).toEqual(exists ? [true, 1] : [false, 0]);
    },
    async expectBoundTo({ fileRefId }: StoredFile, { name }: EntityDefinition, entityId: string) {
      const binding = { entityType: name, entityId, fieldName: "cover" };
      expect(await rows(fileRefEntity, { id: fileRefId })).toMatchObject([binding]);
    },
  };
}

describe("hardDelete removes the files of the row", () => {
  test("bytes, derivatives and refs go, fresh rows and other tenants keep theirs", async () => {
    const [tenant, other] = [tenantWithFiles(), tenantWithFiles()];
    const expired = await tenant.seedOwner("expired");
    // A derivative is only recognized by "<name>-<16 hex chars>".
    const thumbKey = deriveKey(expired.key, `thumb-${"0".repeat(16)}`);
    await provider.write(thumbKey, new Uint8Array([9]), "image/jpeg");
    const attachment = await tenant.seedFile("expired/attachments/a.pdf", [
      docEntity,
      expired.rowId,
      "attachments",
    ]);
    const fresh = await tenant.seedOwner("fresh", docEntity, FRESH);
    const foreign = await other.seedOwner("expired-t2");

    expect((await tenant.cleanup(storedIn())).hardDeleted).toBe(1);

    expect(await tenant.labels(docEntity)).toEqual(["fresh"]);
    await tenant.expectFile(expired, false);
    expect(await provider.exists(thumbKey)).toBe(false);
    await tenant.expectFile(attachment, false);
    await tenant.expectFile(fresh, true);
    await other.expectFile(foreign, true);
    expect(await other.labels(docEntity)).toEqual(["expired-t2"]);
  });

  test("the registered job reaches the file storage too", async () => {
    const { seedOwner, runCleanupJob, labels, expectFile } = tenantWithFiles();
    const file = await seedOwner("expired-via-job");

    await runCleanupJob();

    expect(await labels(docEntity)).toStrictEqual([]);
    await expectFile(file, false);
  });

  test("softDelete and anonymize never touch the bytes", async () => {
    const { seedOwner, cleanup, expectFile } = tenantWithFiles();
    const soft = await seedOwner("soft-expired", softDocEntity);
    const anon = await seedOwner("anon-expired", anonDocEntity);

    expect(await cleanup(storedIn())).toMatchObject({ softDeleted: 1, anonymized: 1 });
    await expectFile(soft, true);
    await expectFile(anon, true);
  });
});

describe("a file another row still holds", () => {
  test("survives when the holder is a row of the same entity", async () => {
    const { seedOwner, seedHolder, cleanup, labels, expectFile } = tenantWithFiles();
    const file = await seedOwner("expired-shared");
    await seedHolder("fresh-shared", docEntity, file);

    expect((await cleanup(storedIn())).hardDeleted).toBe(1);
    expect(await labels(docEntity)).toEqual(["fresh-shared"]);
    await expectFile(file, true);
  });

  test("is rebound to the holder when that is a row of another entity", async () => {
    const tenant = tenantWithFiles();
    const file = await tenant.seedOwner("expired-owner");
    const holder = await tenant.seedHolder("live-holder", holderEntity, file);

    await tenant.cleanup(storedIn());

    expect(await tenant.labels(docEntity)).toStrictEqual([]);
    await tenant.expectFile(file, true);
    await tenant.expectBoundTo(file, holderEntity, holder);
  });

  test("survives when it was bound to no row at all", async () => {
    const tenant = tenantWithFiles();
    const file = await tenant.seedFile("unbound/orig.jpg");
    const expired = await tenant.seed(docEntity, { label: "expired-xshared" });
    await tenant.update(docEntity, expired, { cover: file.fileRefId });
    await tenant.seedHolder("live-other", holderEntity, file);

    expect((await tenant.cleanup(storedIn())).hardDeleted).toBe(1);
    expect(await tenant.labels(docEntity)).toStrictEqual([]);
    expect(await tenant.labels(holderEntity)).toEqual(["live-other"]);
    await tenant.expectFile(file, true);
  });

  test("survives when it is an attachment of another row", async () => {
    const tenant = tenantWithFiles();
    const owner = await tenant.seed(docEntity, { label: "fresh-owner" }, FRESH);
    const file = await tenant.seedFile("fresh-owner/a.jpg", [docEntity, owner, "attachments"]);
    const expired = await tenant.seed(docEntity, { label: "expired-borrower" });
    await tenant.update(docEntity, expired, { cover: file.fileRefId });

    expect((await tenant.cleanup(storedIn())).hardDeleted).toBe(1);
    expect(await tenant.labels(docEntity)).toEqual(["fresh-owner"]);
    await tenant.expectFile(file, true);
  });

  test("is rebound to a soft-deleted holder, and a restore finds it", async () => {
    const tenant = tenantWithFiles();
    const file = await tenant.seedOwner("expired-owner-softheld");
    const holder = await tenant.seedHolder("soft-deleted-holder", softDocEntity, file);
    await tenant.remove(softDocEntity, holder);

    expect((await tenant.cleanup(storedIn())).hardDeleted).toBe(1);
    expect(await tenant.labels(docEntity)).toStrictEqual([]);
    await tenant.expectFile(file, true);
    await tenant.expectBoundTo(file, softDocEntity, holder);

    const reader = colleagueOf(tenant.user, ["Reader"]);
    await stack.http.writeOk("c8-fixtures:write:c8-soft-doc:restore", { id: holder }, reader);
    const download = await stack.app.request(`/api/files/${file.fileRefId}`, {
      headers: { Authorization: `Bearer ${await stack.jwt.sign(reader)}` },
    });
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(BYTES);
  });
});

describe("a file that cannot be removed", () => {
  test("a rebind that throws keeps the row, the sweep goes on", async () => {
    const tenant = tenantWithFiles();
    const file = await tenant.seedOwner("expired-rebind-throws");
    await tenant.seedHolder("live-strict-holder", strictHolderEntity, file);
    await tenant.seed(docEntity, { label: "expired-plain" });

    const result = await tenant.cleanup(storedIn());

    expect(skipsOf(result, docEntity)).toEqual(["file_delete_failed"]);
    expect(await tenant.labels(docEntity)).toEqual(["expired-rebind-throws"]);
    await tenant.expectFile(file, true);
  });

  test("a storage list that throws keeps the row, the sweep goes on", async () => {
    const { seedOwner, seed, cleanup, labels, expectFile } = tenantWithFiles();
    const file = await seedOwner("expired-list-throws");
    await seed(docEntity, { label: "expired-plain" });

    const result = await cleanup(failingList("AccessDenied"));

    expect(skipsOf(result, docEntity)).toEqual(["file_delete_failed"]);
    expect(await labels(docEntity)).toEqual(["expired-list-throws"]);
    await expectFile(file, true);
  });

  test("a storage delete that fails keeps row and file until the next run", async () => {
    const { seedOwner, cleanup, labels, expectFile } = tenantWithFiles();
    const file = await seedOwner("expired-fails");

    const failed = await cleanup(failingDelete([file.key]));
    expect(failed.hardDeleted).toBe(0);
    expect(skipsOf(failed, docEntity)).toEqual(["file_delete_failed"]);
    expect(await labels(docEntity)).toEqual(["expired-fails"]);
    await expectFile(file, true);

    expect((await cleanup(storedIn())).hardDeleted).toBe(1);
    expect(await labels(docEntity)).toStrictEqual([]);
    await expectFile(file, false);
  });

  test("stuck rows do not starve the row behind them (batchLimit 2)", async () => {
    const { seedOwner, seed, cleanup, labels } = tenantWithFiles();
    const stuck = [await seedOwner("stuck-a"), await seedOwner("stuck-b")];
    await seed(docEntity, { label: "no-files" });

    const storage = failingDelete(stuck.map(({ key }) => key));
    expect((await cleanup({ ...storage, batchLimit: 2 })).hardDeleted).toBe(1);
    expect(await labels(docEntity)).toEqual(["stuck-a", "stuck-b"]);
  });

  test("without a file storage the row stays", async () => {
    const { seedOwner, cleanup, labels, expectFile } = tenantWithFiles();
    const file = await seedOwner("expired-no-storage");

    const result = await cleanup();

    expect(result.hardDeleted).toBe(0);
    expect(skipsOf(result, docEntity)).toEqual(["missing_file_storage"]);
    expect(await labels(docEntity)).toEqual(["expired-no-storage"]);
    await expectFile(file, true);
  });

  test("the log names error class and count, never the key or the adapter's text", async () => {
    const { seedOwner, cleanup } = tenantWithFiles();
    await seedOwner("Max-Mustermann");
    const warnings: string[] = [];
    const recorder: Logger = {
      info() {},
      warn: (message, data) => warnings.push(`${message} ${JSON.stringify(data ?? {})}`),
      error() {},
      debug() {},
      child: () => recorder,
    };
    setProcessLogger(recorder);
    try {
      await cleanup(failingList("Max Mustermann +49 170 1234567"));
    } finally {
      setProcessLogger(null);
    }

    const logged = warnings.join("\n");
    expect(logged).toContain("storage cleanup threw: Error");
    expect(logged).toContain("storage delete failed for 1 file(s)");
    expect(logged).not.toContain("Mustermann");
    expect(logged).not.toContain("1234567");
  });
});
