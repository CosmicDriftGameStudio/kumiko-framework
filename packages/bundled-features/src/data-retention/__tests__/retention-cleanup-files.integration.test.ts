// hardDelete deletes a row's file/image/files/images
// bytes (+ derivatives) and fileRef rows, not just the row itself.
//
// Verifies the negative cases where a data-loss/leak bug hides:
//   - fresh rows + other rows' files are NEVER touched
//   - a fileRef SHARED with another row of the same entity survives (bytes +
//     row) even though the row that's being purged references it too
//   - a storage-delete failure fails the row closed (row + fileRef survive,
//     skipped "file_delete_failed") and converges on the next run
//   - no file storage wired at all → row stays, skipped "missing_file_storage"
//   - softDelete/anonymize entities with file fields never touch bytes
//   - the registered cron handler forwards ctx.services.files, not just direct calls

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";

import {
  asRawClient,
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  bridgeStub,
  createEntity,
  createFilesField,
  createImageField,
  createSystemUser,
  createTextField,
  defineEntityDetailHandler,
  defineEntityRestoreHandler,
  defineFeature,
  type JobContext,
} from "@cosmicdrift/kumiko-framework/engine";
import { runSeedWritesAt, SEED_MODE_ENV } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createFileContext,
  createInMemoryFileProvider,
  deriveKey,
  type FileStorageProvider,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { type Logger, setProcessLogger } from "@cosmicdrift/kumiko-framework/logging";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  deleteRowViaEventStore,
  seedRowViaEventStore,
  setupTestStackForSuite,
  updateRowViaEventStore,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import { createDataRetentionFeature } from "../feature.ts";
import { runRetentionCleanup } from "../run-retention-cleanup.ts";

// hardDelete entity with BOTH a single (image) and a plural (files) field —
// covers the column-value path AND the file_refs-lookup path in one entity.
const docEntity = createEntity({
  name: "c8-doc",
  table: "read_c8_doc",
  fields: {
    label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    cover: createImageField(),
    attachments: createFilesField(),
  },
  retention: { keepFor: "30d", strategy: "hardDelete" },
});

// softDelete entity with a file field — the strategy's own path (mark
// is_deleted) must never touch bytes; only hardDelete does.
const softDocEntity = createEntity({
  name: "c8-soft-doc",
  table: "read_c8_soft_doc",
  softDelete: true,
  fields: {
    label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    cover: createImageField(),
  },
  retention: { keepFor: "30d", strategy: "softDelete" },
});

// anonymize entity with a file field — same guarantee for the anonymize path.
const anonDocEntity = createEntity({
  name: "c8-anon-doc",
  table: "read_c8_anon_doc",
  fields: {
    label: {
      ...createTextField({ required: true, personal: false, reason: "test_fixture" }),
      anonymize: () => "[ANONYMIZED]",
    },
    cover: createImageField(),
  },
  retention: { keepFor: "30d", strategy: "anonymize" },
});

// No retention policy: only holds an image field, so a fileRef can be shared
// across entity types.
const otherDocEntity = createEntity({
  name: "c8-other-doc",
  table: "read_c8_other_doc",
  fields: {
    label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    cover: createImageField(),
  },
});

// Live holder whose field rejects the test file (.jpg key), so rebinding onto it throws.
const strictDocEntity = createEntity({
  name: "c8-strict-doc",
  table: "read_c8_strict_doc",
  fields: {
    label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    cover: createImageField({ accept: ["png"] }),
  },
});

const c8Feature = defineFeature("c8-retention-file-fixtures", (r) => {
  r.entity(otherDocEntity);
  r.entity(strictDocEntity);
  r.entity(docEntity);
  r.entity(softDocEntity);
  r.writeHandler(
    defineEntityRestoreHandler("c8-soft-doc", softDocEntity, { access: { roles: ["Reader"] } }),
  );
  r.queryHandler(
    defineEntityDetailHandler("c8-soft-doc", softDocEntity, { access: { roles: ["Reader"] } }),
  );
  r.entity(anonDocEntity);
});

const noopLogger: JobContext["obs"]["log"] = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return noopLogger;
  },
};

const T1 = "33333333-3333-3333-3333-333333333333";
const T2 = "44444444-4444-4444-4444-444444444444";

let provider: ReturnType<typeof createInMemoryFileProvider>;
let now: ReturnType<ReturnType<typeof getTemporal>["Now"]["instant"]>;
let pastIso: string;
let withinIso: string;
let fileRefCrud: ReturnType<typeof createEventStoreExecutor>;

const stack = setupTestStackForSuite(() => {
  provider = createInMemoryFileProvider();

  return {
    features: [createDataRetentionFeature(), c8Feature],
    files: { storageProvider: provider },
  };
});

beforeAll(async () => {
  fileRefCrud = createEventStoreExecutor(fileRefsTable, fileRefEntity, { entityName: "fileRef" });
  now = getTemporal().Now.instant();
  pastIso = now.subtract({ hours: 60 * 24 }).toString();
  withinIso = now.subtract({ hours: 10 * 24 }).toString();
});

function filesCtx(p: FileStorageProvider = provider) {
  return createFileContext(() => Promise.resolve(p));
}

type DocEntity = Parameters<typeof buildEntityTable>[0];

// Back-dated create events give the row its inserted_at, the column the retention policy reads.
async function seedDoc(
  entity: DocEntity,
  tenantId: string,
  label: string,
  insertedAtIso: string,
): Promise<string> {
  const id = crypto.randomUUID();
  await withEnv({ [SEED_MODE_ENV]: "1" }, () =>
    runSeedWritesAt(getTemporal().Instant.from(insertedAtIso), () =>
      seedRowViaEventStore(stack.db, buildEntityTable(entity), { id, tenantId, label }),
    ),
  );
  return id;
}

async function setCover(
  entity: DocEntity,
  rowId: string,
  fileRefId: string,
  tenantId: string = T1,
): Promise<void> {
  await updateRowViaEventStore(
    stack.db,
    { table: buildEntityTable(entity), entity, entityName: entity.name },
    { id: rowId },
    { cover: fileRefId },
    { tenantId },
  );
}

async function seedFileRef(
  entityName: string | null,
  entityId: string | null,
  fieldName: string | null,
  key: string,
  tenantId: string = T1,
): Promise<string> {
  await provider.write(key, new Uint8Array([1, 2, 3]), "application/octet-stream");
  const tdb = createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test inspects file rows across tenants after the retention sweep",
  });
  const id = crypto.randomUUID();
  const res = await fileRefCrud.create(
    {
      id,
      storageKey: key,
      fileName: "f.bin",
      mimeType: "application/octet-stream",
      size: 3,
      entityType: entityName,
      entityId,
      fieldName,
    },
    createSystemUser(tenantId),
    tdb,
  );
  expect(res.isSuccess).toBe(true);
  return id;
}

// A row whose cover points at a fileRef bound to that very row.
async function seedDocWithCover(
  label: string,
  key: string,
  { entity = docEntity, tenantId = T1 }: { entity?: DocEntity; tenantId?: string } = {},
): Promise<{ rowId: string; fileRefId: string }> {
  const rowId = await seedDoc(entity, tenantId, label, pastIso);
  const fileRefId = await seedFileRef(entity.name, rowId, "cover", key, tenantId);
  await setCover(entity, rowId, fileRefId, tenantId);
  return { rowId, fileRefId };
}

function runCleanup(
  options: { files?: ReturnType<typeof filesCtx>; batchLimit?: number } = { files: filesCtx() },
) {
  return runRetentionCleanup({
    db: stack.db,
    registry: stack.registry,
    tenantId: T1,
    preloadedTenantPreset: null,
    now,
    ...options,
  });
}

function providerFailingList(message: string): FileStorageProvider {
  return {
    ...provider,
    list: async () => {
      throw new Error(message);
    },
  };
}

function providerFailingDelete(fails: (key: string) => boolean): FileStorageProvider {
  return {
    ...provider,
    delete: async (k: string) => {
      if (fails(k)) throw new Error("boom");
      return provider.delete(k);
    },
  };
}

async function expectFile(key: string, fileRefId: string, exists: boolean): Promise<void> {
  expect(await provider.exists(key)).toBe(exists);
  expect(await fileRefExists(fileRefId)).toBe(exists);
}

async function expectBoundTo(fileRefId: string, entityType: string, entityId: string) {
  const [ref] = await selectMany<Record<string, unknown>>(stack.db, fileRefsTable, {
    id: fileRefId,
  });
  expect(ref).toMatchObject({ entityType, entityId, fieldName: "cover" });
}

async function fileRefExists(id: string): Promise<boolean> {
  const rows = await asRawClient(stack.db).unsafe(`SELECT id FROM file_refs WHERE id = $1`, [id]);
  return (rows as unknown[]).length > 0;
}

async function labels(table: string, tenantId: string): Promise<string[]> {
  const rows = (await asRawClient(stack.db).unsafe(
    `SELECT label FROM ${table} WHERE tenant_id = $1 ORDER BY label`,
    [tenantId],
  )) as { label: string }[];
  return rows.map((r) => r.label);
}

beforeEach(async () => {
  await resetEventStore(stack, [
    "read_c8_doc",
    "read_c8_soft_doc",
    "read_c8_anon_doc",
    "read_c8_other_doc",
    "read_c8_strict_doc",
    fileRefsTable,
  ]);
  provider.clear();
});

describe("runRetentionCleanup :: hardDelete purges file bytes + derivatives + fileRefs", () => {
  test("expired row: bytes + derivatives + fileRefs (single + plural field) gone; fresh + other-tenant untouched", async () => {
    const coverKey = "t1/expired/cover/orig.jpg";
    const expired = await seedDocWithCover("expired", coverKey);
    // Derivative-suffix grammar is "<name>-<16 hex chars>" (variantSuffix),
    // not a bare variant name — see isDerivativeKeyOf/DERIVATIVE_SUFFIX_PATTERN.
    const thumbKey = deriveKey(coverKey, "thumb-0123456789abcdef");
    await provider.write(thumbKey, new Uint8Array([9]), "image/jpeg");
    const attKey = "t1/expired/attachments/a.pdf";
    const attId = await seedFileRef("c8-doc", expired.rowId, "attachments", attKey);

    const freshId = await seedDoc(docEntity, T1, "fresh", withinIso);
    const freshKey = "t1/fresh/cover/orig.jpg";
    const freshRefId = await seedFileRef("c8-doc", freshId, "cover", freshKey);
    await setCover(docEntity, freshId, freshRefId);

    const otherKey = "t2/expired/cover/orig.jpg";
    const other = await seedDocWithCover("expired-t2", otherKey, { tenantId: T2 });

    const result = await runCleanup();

    expect(result.hardDeleted).toBe(1);
    expect(await labels("read_c8_doc", T1)).toEqual(["fresh"]);
    await expectFile(coverKey, expired.fileRefId, false);
    expect(await provider.exists(thumbKey)).toBe(false);
    await expectFile(attKey, attId, false);
    await expectFile(freshKey, freshRefId, true);
    await expectFile(otherKey, other.fileRefId, true);
    expect(await labels("read_c8_doc", T2)).toEqual(["expired-t2"]);
  });

  test("shared fileRef (same entity, second row) survives even though its owning row is purged", async () => {
    const key = "t1/shared/cover/orig.jpg";
    const owner = await seedDocWithCover("expired-shared", key);
    const rowB = await seedDoc(docEntity, T1, "fresh-shared", withinIso);
    await setCover(docEntity, rowB, owner.fileRefId);

    const result = await runCleanup();

    expect(result.hardDeleted).toBe(1);
    expect(await labels("read_c8_doc", T1)).toEqual(["fresh-shared"]);
    await expectFile(key, owner.fileRefId, true);
  });

  test("a fileRef bound to the purged row but held by another entity's live row is rebound to that holder", async () => {
    const owner = await seedDocWithCover("expired-owner", "t1/rebind/cover/orig.jpg");
    const rowB = await seedDoc(otherDocEntity, T1, "live-holder", withinIso);
    await setCover(otherDocEntity, rowB, owner.fileRefId);

    await runCleanup();

    expect(await labels("read_c8_doc", T1)).toEqual([]);
    expect(await provider.exists("t1/rebind/cover/orig.jpg")).toBe(true);
    await expectBoundTo(owner.fileRefId, "c8-other-doc", rowB);
  });

  test("unbound fileRef shared with another entity type's live row survives", async () => {
    const rowA = await seedDoc(docEntity, T1, "expired-xshared", pastIso);
    const rowB = await seedDoc(otherDocEntity, T1, "live-other", withinIso);
    const key = "t1/xshared/cover/orig.jpg";
    const sharedId = await seedFileRef(null, null, null, key);
    await setCover(docEntity, rowA, sharedId);
    await setCover(otherDocEntity, rowB, sharedId);

    const result = await runCleanup();

    expect(result.hardDeleted).toBe(1);
    expect(await labels("read_c8_doc", T1)).toEqual([]);
    expect(await labels("read_c8_other_doc", T1)).toEqual(["live-other"]);
    await expectFile(key, sharedId, true);
  });

  test("a soft-deleted holder still holds the file: it survives, is rebound to it, and a restore finds it", async () => {
    const key = "t1/soft-holder/cover/orig.jpg";
    const owner = await seedDocWithCover("expired-owner-softheld", key);
    const rowB = await seedDoc(softDocEntity, T1, "soft-deleted-holder", withinIso);
    await setCover(softDocEntity, rowB, owner.fileRefId);
    await deleteRowViaEventStore(
      stack.db,
      {
        table: buildEntityTable(softDocEntity),
        entity: softDocEntity,
        entityName: softDocEntity.name,
      },
      { id: rowB },
      { tenantId: T1 },
    );

    const result = await runCleanup();

    expect(result.hardDeleted).toBe(1);
    expect(await labels("read_c8_doc", T1)).toEqual([]);
    expect(await provider.exists(key)).toBe(true);
    await expectBoundTo(owner.fileRefId, "c8-soft-doc", rowB);

    const reader = createTestUser({ id: 1, tenantId: T1, roles: ["Reader"] });
    await stack.http.writeOk(
      "c8-retention-file-fixtures:write:c8-soft-doc:restore",
      { id: rowB },
      reader,
    );
    const download = await stack.app.request(`/api/files/${owner.fileRefId}`, {
      headers: { Authorization: `Bearer ${await stack.jwt.sign(reader)}` },
    });
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  test("a throwing rebind skips the row (file_delete_failed) without aborting the tenant run", async () => {
    const key = "t1/rebind-throws/cover/orig.jpg";
    const owner = await seedDocWithCover("expired-rebind-throws", key);
    const holderRow = await seedDoc(strictDocEntity, T1, "live-strict-holder", withinIso);
    await setCover(strictDocEntity, holderRow, owner.fileRefId);
    await seedDoc(docEntity, T1, "expired-plain", pastIso);

    const result = await runCleanup();

    expect(result.skipped).toContainEqual({ entityName: "c8-doc", reason: "file_delete_failed" });
    expect(await labels("read_c8_doc", T1)).toEqual(["expired-rebind-throws"]);
    await expectFile(key, owner.fileRefId, true);
  });

  test("a storage failure logs the error class and a count, never the storage key or the adapter text", async () => {
    await seedDocWithCover("expired-pii-key", "t1/Max-Mustermann/cover/orig.jpg");
    const warnings: string[] = [];
    const recorder: Logger = {
      info() {},
      warn: (msg, data) => {
        warnings.push(`${msg} ${JSON.stringify(data ?? {})}`);
      },
      error() {},
      debug() {},
      child: () => recorder,
    };
    setProcessLogger(recorder);

    try {
      await runCleanup({ files: filesCtx(providerFailingList("Max Mustermann +49 170 1234567")) });
    } finally {
      setProcessLogger(null);
    }

    const logged = warnings.join("\n");
    expect(logged).toContain("storage cleanup threw: Error");
    expect(logged).toContain("storage delete failed for 1 file(s)");
    expect(logged).not.toContain("Mustermann");
    expect(logged).not.toContain("1234567");
  });

  test("a throwing storage list() skips the row (file_delete_failed) without aborting the tenant run", async () => {
    const key = "t1/list-throws/cover/orig.jpg";
    const { fileRefId } = await seedDocWithCover("expired-list-throws", key);
    await seedDoc(docEntity, T1, "expired-plain", pastIso);

    const result = await runCleanup({ files: filesCtx(providerFailingList("AccessDenied")) });

    expect(result.skipped).toContainEqual({ entityName: "c8-doc", reason: "file_delete_failed" });
    expect(await labels("read_c8_doc", T1)).toEqual(["expired-list-throws"]);
    await expectFile(key, fileRefId, true);
  });

  test("storage-delete failure fails the row closed; skipped + convergence on retry", async () => {
    const key = "t1/fails/cover/orig.jpg";
    const { fileRefId } = await seedDocWithCover("expired-fails", key);

    const failingProvider = providerFailingDelete((k) => k === key);
    const failed = await runCleanup({ files: filesCtx(failingProvider) });

    expect(failed.hardDeleted).toBe(0);
    expect(failed.skipped).toContainEqual({ entityName: "c8-doc", reason: "file_delete_failed" });
    expect(await labels("read_c8_doc", T1)).toEqual(["expired-fails"]);
    await expectFile(key, fileRefId, true);

    const retried = await runCleanup();
    expect(retried.hardDeleted).toBe(1);
    expect(await labels("read_c8_doc", T1)).toEqual([]);
    await expectFile(key, fileRefId, false);
  });

  test("rows stuck on storage failure do not starve rows behind them (batchLimit=2)", async () => {
    await seedDocWithCover("stuck-a", "t1/stuck-a/cover/orig.jpg");
    await seedDocWithCover("stuck-b", "t1/stuck-b/cover/orig.jpg");
    await seedDoc(docEntity, T1, "no-files", pastIso);
    const failingProvider = providerFailingDelete((k) => k.startsWith("t1/stuck-"));

    const result = await runCleanup({ files: filesCtx(failingProvider), batchLimit: 2 });

    expect(result.hardDeleted).toBe(1);
    expect(await labels("read_c8_doc", T1)).toEqual(["stuck-a", "stuck-b"]);
  });

  test("no file storage wired → row stays, skipped missing_file_storage", async () => {
    const key = "t1/no-storage/cover/orig.jpg";
    const { fileRefId } = await seedDocWithCover("expired-no-storage", key);

    const result = await runCleanup({});

    expect(result.hardDeleted).toBe(0);
    expect(result.skipped).toContainEqual({
      entityName: "c8-doc",
      reason: "missing_file_storage",
    });
    expect(await labels("read_c8_doc", T1)).toEqual(["expired-no-storage"]);
    expect(await fileRefExists(fileRefId)).toBe(true);
  });

  test("softDelete and anonymize entities with a file field never touch bytes", async () => {
    const softKey = "t1/soft/cover/orig.jpg";
    const soft = await seedDocWithCover("soft-expired", softKey, { entity: softDocEntity });
    const anonKey = "t1/anon/cover/orig.jpg";
    const anon = await seedDocWithCover("anon-expired", anonKey, { entity: anonDocEntity });

    const result = await runCleanup();

    expect(result.softDeleted).toBe(1);
    expect(result.anonymized).toBe(1);
    await expectFile(softKey, soft.fileRefId, true);
    await expectFile(anonKey, anon.fileRefId, true);
  });

  test("the registered job handler forwards ctx.files — bytes gone after the cron runs", async () => {
    const key = "t1/via-job/cover/orig.jpg";
    const { fileRefId } = await seedDocWithCover("expired-via-job", key);

    const job = stack.registry.getJob("data-retention:job:retention-cleanup");
    expect(job).toBeDefined();
    if (!job) return;

    const ctx: JobContext = {
      db: createTenantDb({
        db: stack.db,
        tenantId: T1,
        mode: "tenant",
        grants: {
          unsafeRaw: {
            reason: "per-tenant fan-out cleanup using raw helpers",
            grants: ["unsafeRaw"],
          },
        },
      }),
      registry: stack.registry,
      systemUser: { id: "system", tenantId: T1, roles: ["all"] },
      triggeredBy: null,
      attempt: 1,
      finalAttempt: true,
      defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
      canDefer: false,
      ...bridgeStub({ services: { files: filesCtx() }, log: noopLogger }),
    };
    await job.handler({}, ctx);

    expect(await labels("read_c8_doc", T1)).toEqual([]);
    await expectFile(key, fileRefId, false);
  });
});
