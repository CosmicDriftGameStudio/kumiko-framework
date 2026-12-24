// Removed files of a record: listing, viewing, restoring and deleting them for good ahead of the
// retention period.

import { describe, expect, test } from "bun:test";
import {
  colleagueOf,
  resetPiiSubjectKmsForTests,
  runJob,
  updateRowViaEventStore,
  userOfNewTenant,
  writtenAt,
} from "@cosmicdrift/kumiko-testing/helpers";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "../../crypto/index.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createBooleanField,
  createEmbeddedListField,
  createEntity,
  createFileField,
  createFilesField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { SOFT_DELETE_CLEANUP_JOB } from "../../engine/soft-delete-cleanup.ts";
import { eventsTable } from "../../event-store/index.ts";
import type { DeletedFileEntry } from "../index.ts";
import { deriveKey } from "../index.ts";
import {
  filesStage,
  pngBytes,
  pngFile,
  requiredText,
  storageWithOutages,
  tenantsWithJobs,
} from "./files-stage.ts";

class UnreachableKms extends InMemoryKmsAdapter {
  override async getKey(): Promise<never> {
    throw new Error("simulated key service outage");
  }
}

const dossierEntity = createEntity({
  name: "dossier",
  table: "deleted_files_dossiers",
  fields: {
    label: requiredText,
    cover: createFileField(),
    photos: createFilesField({ maxCount: 2 }),
    isArchived: createBooleanField({ default: false }),
    rows: createEmbeddedListField(
      { scan: { type: "files" } },
      { personal: false, reason: "test_fixture" },
    ),
  },
  lockedWhen: { field: "isArchived", eq: true },
});
const dossierTable = buildEntityTable(dossierEntity);

const vaultEntity = createEntity({
  name: "vault",
  table: "deleted_files_vaults",
  fields: {
    label: { ...requiredText, searchable: true, access: { read: ["TenantAdmin"] } },
    cover: createFileField(),
    secret: createFileField({ access: { read: ["TenantAdmin"] } }),
  },
});

const contractEntity = createEntity({
  name: "contract",
  table: "deleted_files_contracts",
  fields: { label: requiredText, scan: createFileField() },
  retention: { keepFor: "10y", strategy: "blockDelete", reference: "createdAt" },
});

const { undeletable, provider } = storageWithOutages();
const { jobs, userOf } = tenantsWithJobs();
const files = filesStage({
  jobs,
  features: [
    defineFeature("dossiers", (r) => {
      r.crud(dossierEntity, {
        write: { access: { roles: ["Clerk", "TenantAdmin", "Admin"] } },
        read: { access: { roles: ["Clerk", "Reader", "TenantAdmin", "Admin", "SystemAdmin"] } },
      });
      r.crud(vaultEntity, {
        write: { access: { roles: ["Clerk", "TenantAdmin", "Admin"] } },
        read: { access: { roles: ["Clerk", "TenantAdmin", "Admin"] } },
      });
      r.crud(contractEntity, {
        write: { access: { roles: ["TenantAdmin"] } },
        read: { access: { roles: ["TenantAdmin"] } },
      });
    }),
    defineFeature("user", () => ({
      resolveUserDisplayNames: async (_db: unknown, ids: readonly string[]) =>
        new Map(ids.map((id) => [id, `name of ${id}`])),
    })),
  ],
  routes: {
    accessGuard: ({ fileRef, operation }) =>
      fileRef.fileName === "guarded.png" ||
      (fileRef.fileName === "undeletable.png" && operation === "delete")
        ? "deny"
        : "allow",
  },
  provider,
});
const dossiers = files.records("dossiers", "dossier");
const contracts = files.records("dossiers", "contract");
const vaults = files.records("dossiers", "vault");

const REASON = "uploaded to the wrong record";
const DELETED_QUERY = "files:query:deleted-files";
const RESTORE = "files:write:restore-file";
const PURGE = "files:write:purge-file";

function people() {
  const admin = userOfNewTenant(["TenantAdmin"]);
  return {
    admin,
    clerk: colleagueOf(admin, ["Clerk"]),
    reader: colleagueOf(admin, ["Reader"]),
    platform: colleagueOf(admin, ["SystemAdmin"]),
    stranger: userOfNewTenant(["TenantAdmin"]),
  };
}

const newDossier = (user: SessionUser) => dossiers.create(user, { label: "Lease" });

async function attach(
  user: SessionUser,
  entityId: string,
  fieldName: string,
  fileName = "lease-scan.png",
) {
  const [topField = "", subField] = fieldName.split(".");
  const file = await files.uploaded(user, pngFile(fileName), {
    entityType: "dossier",
    entityId,
    fieldName: topField,
    ...(subField && { subField }),
  });
  const derivativeKey = deriveKey(file.storageKey, `thumb-${"a".repeat(16)}`);
  await files.storage.write(derivativeKey, pngBytes(), "image/png");
  return { ...file, derivativeKey };
}

async function versionOf(user: SessionUser, id: string): Promise<number> {
  return Number((await dossiers.detail(user, id))["version"]);
}

async function save(user: SessionUser, id: string, changes: Record<string, unknown>) {
  await dossiers.update(user, id, changes, await versionOf(user, id));
}

/** A dossier whose cover was uploaded and then taken out of the field again. */
async function removedCover(user: SessionUser) {
  const dossierId = await newDossier(user);
  const file = await attach(user, dossierId, "cover");
  await save(user, dossierId, { cover: file.id });
  await save(user, dossierId, { cover: null });
  return { dossierId, file };
}

async function listed(user: SessionUser, entityId: string): Promise<DeletedFileEntry[]> {
  const result = await files.stack.http.queryOk<{ rows: DeletedFileEntry[] }>(
    DELETED_QUERY,
    { entityType: "dossier", entityId },
    user,
  );
  return result.rows;
}

const restore = (user: SessionUser, fileRefId: string) =>
  files.stack.http.writeOk(RESTORE, { fileRefId }, user);
const restoreErr = (user: SessionUser, fileRefId: string) =>
  files.stack.http.writeErr(RESTORE, { fileRefId }, user);
const purge = (user: SessionUser, fileRefId: string) =>
  files.stack.http.writeOk(PURGE, { fileRefId, reason: REASON }, user);
const purgeErr = (user: SessionUser, fileRefId: string, reason = REASON) =>
  files.stack.http.writeErr(PURGE, { fileRefId, reason }, user);

const purgeEvents = () =>
  selectMany<{ payload: Record<string, unknown> }>(files.stack.db, eventsTable, {
    type: "files:event:file-purged",
  });

describe("listing and viewing removed files", () => {
  test("shows each caller what they may do and hides the file from everyone else", async () => {
    const { admin, clerk, reader, platform, stranger } = people();
    const { dossierId, file } = await removedCover(clerk);

    expect(await listed(clerk, dossierId)).toMatchObject([
      {
        id: file.id,
        fieldName: "cover",
        fileName: "lease-scan.png",
        canRestore: true,
        restoreBlockedBy: null,
        canPurge: false,
        insertedByName: `name of ${clerk.id}`,
        deletedByName: `name of ${clerk.id}`,
      },
    ]);
    const [entry] = await listed(admin, dossierId);
    expect(entry).toMatchObject({ canRestore: true, canPurge: true });
    const retention = Temporal.Instant.from(String(entry?.purgeAt)).since(
      Temporal.Instant.from(String(entry?.deletedAt)),
    );
    expect(retention.total("hours")).toBe(30 * 24);
    expect(await listed(reader, dossierId)).toEqual([]);
    expect(await listed(platform, dossierId)).toEqual([]);

    const viewed = await files.request(clerk, `${file.id}/deleted`);
    expect(viewed.status).toBe(200);
    expect(viewed.headers.get("Cache-Control")).toBe("no-store");
    expect(new Uint8Array(await viewed.arrayBuffer())).toEqual(pngBytes());
    expect(await files.statuses(`${file.id}/deleted`, reader, stranger)).toEqual([404, 404]);
    expect((await files.request(undefined, `${file.id}/deleted`)).status).not.toBe(200);
    expect(await files.statuses(file.id, clerk, admin)).toEqual([404, 404]);
  });

  test("an app guard that denies the read hides the file from every action", async () => {
    const { admin } = people();
    const dossierId = await newDossier(admin);
    const file = await attach(admin, dossierId, "cover", "guarded.png");
    await save(admin, dossierId, { cover: file.id });
    await save(admin, dossierId, { cover: null });

    expect(await listed(admin, dossierId)).toEqual([]);
    expect(await files.statuses(`${file.id}/deleted`, admin)).toEqual([404]);
    expect((await restoreErr(admin, file.id)).httpStatus).toBe(404);
    expect((await purgeErr(admin, file.id)).httpStatus).toBe(404);
    expect((await files.fileRow(file.id))?.isDeleted).toBe(true);
  });

  test("an app guard that denies only the delete shows the file but takes the purge away", async () => {
    const { admin } = people();
    const dossierId = await newDossier(admin);
    const file = await attach(admin, dossierId, "cover", "undeletable.png");
    await save(admin, dossierId, { cover: file.id });
    await save(admin, dossierId, { cover: null });

    expect(await listed(admin, dossierId)).toMatchObject([
      { id: file.id, canRestore: true, canPurge: false },
    ]);
    expect((await purgeErr(admin, file.id)).httpStatus).toBe(403);
    expect((await files.fileRow(file.id))?.isDeleted).toBe(true);
  });

  test("brings a file moved into a field the caller may not read back into that field only", async () => {
    const { admin, clerk } = people();
    const otherAdmin = colleagueOf(admin, ["Admin"]);
    const vaultId = await vaults.create(admin, { label: "Lease" });
    const file = await files.uploaded(admin, pngFile("salary.png"), {
      entityType: "vault",
      entityId: vaultId,
      fieldName: "cover",
    });
    const saveVault = async (changes: Record<string, unknown>) =>
      vaults.update(
        admin,
        vaultId,
        changes,
        Number((await vaults.detail(admin, vaultId))["version"]),
      );
    await saveVault({ cover: file.id });
    await saveVault({ cover: null, secret: file.id });
    await saveVault({ secret: null });
    expect((await files.fileRow(file.id))?.fieldName).toBe("secret");

    const listedFor = async (user: SessionUser) =>
      (
        await files.stack.http.queryOk<{ rows: DeletedFileEntry[] }>(
          DELETED_QUERY,
          { entityType: "vault", entityId: vaultId },
          user,
        )
      ).rows;
    expect(await listedFor(clerk)).toEqual([]);
    expect(await listedFor(otherAdmin)).toEqual([]);
    expect(await files.statuses(`${file.id}/deleted`, clerk, otherAdmin)).toEqual([404, 404]);
    expect((await restoreErr(clerk, file.id)).httpStatus).toBe(404);
    expect((await purgeErr(otherAdmin, file.id)).httpStatus).toBe(404);
    expect((await files.fileRow(file.id))?.isDeleted).toBe(true);
    expect(await listedFor(admin)).toMatchObject([{ id: file.id, fieldName: "secret" }]);

    await restore(admin, file.id);
    expect(await vaults.detail(admin, vaultId)).toMatchObject({ cover: null, secret: file.id });
    expect(JSON.stringify(await vaults.detail(clerk, vaultId))).not.toContain(file.id);
  });

  test("restores a file deleted while a restricted field still named it into no other field", async () => {
    const { admin, clerk } = people();
    const vaultId = await vaults.create(admin, { label: "Lease" });
    const file = await files.uploaded(admin, pngFile("salary.png"), {
      entityType: "vault",
      entityId: vaultId,
      fieldName: "cover",
    });
    const version = async () => Number((await vaults.detail(admin, vaultId))["version"]);
    await vaults.update(admin, vaultId, { cover: file.id }, await version());
    await vaults.update(admin, vaultId, { cover: null, secret: file.id }, await version());
    expect((await files.request(admin, file.id, { method: "DELETE" })).ok).toBe(true);

    const listed = await files.stack.http.queryOk<{ rows: DeletedFileEntry[] }>(
      DELETED_QUERY,
      { entityType: "vault", entityId: vaultId },
      admin,
    );
    expect(listed.rows).toMatchObject([{ id: file.id, fieldName: "secret" }]);
    await restore(admin, file.id);
    expect(await vaults.detail(admin, vaultId)).toMatchObject({ cover: null, secret: file.id });
    expect(JSON.stringify(await vaults.detail(clerk, vaultId))).not.toContain(file.id);
  });

  test("another tenant learns nothing and changes nothing", async () => {
    const { clerk, stranger } = people();
    const { file } = await removedCover(clerk);

    expect((await restoreErr(stranger, file.id)).httpStatus).toBe(404);
    expect((await purgeErr(stranger, file.id)).httpStatus).toBe(404);
    expect((await files.fileRow(file.id))?.isDeleted).toBe(true);
  });
});

describe("restoring a removed file", () => {
  test("puts it back into the same field of the same record and touches nothing else", async () => {
    const { clerk } = people();
    const dossierId = await newDossier(clerk);
    const first = await attach(clerk, dossierId, "photos");
    const second = await attach(clerk, dossierId, "photos");
    await save(clerk, dossierId, { photos: [first.id, second.id] });
    await save(clerk, dossierId, { photos: [second.id] });
    const before = await dossiers.detail(clerk, dossierId);

    await restore(clerk, first.id);

    const after = await dossiers.detail(clerk, dossierId);
    expect((after["photos"] as { id: string }[]).map((p) => p.id ?? p)).toEqual([
      second.id,
      first.id,
    ]);
    expect(after["cover"]).toEqual(before["cover"]);
    expect(after["label"]).toEqual(before["label"]);
    expect((await files.fileRow(first.id))?.isDeleted).toBe(false);
    expect((await files.request(clerk, first.id)).status).toBe(200);
  });

  test("needs write access to the record", async () => {
    const { clerk, reader } = people();
    const { file } = await removedCover(clerk);

    expect((await restoreErr(reader, file.id)).httpStatus).toBe(404);
    expect((await files.fileRow(file.id))?.isDeleted).toBe(true);
    await restore(clerk, file.id);
    expect((await files.fileRow(file.id))?.isDeleted).toBe(false);
  });

  test("never replaces the file that took a single field over", async () => {
    const { clerk } = people();
    const { dossierId, file } = await removedCover(clerk);
    const replacement = await attach(clerk, dossierId, "cover");
    await save(clerk, dossierId, { cover: replacement.id });

    expect(await listed(clerk, dossierId)).toMatchObject([
      { canRestore: false, restoreBlockedBy: "field_full" },
    ]);
    expect((await restoreErr(clerk, file.id)).details).toMatchObject({ reason: "field_full" });
    expect((await files.fileRow(file.id))?.isDeleted).toBe(true);
    expect((await files.fileRow(replacement.id))?.isDeleted).toBe(false);
  });

  test("refuses a list field that is full", async () => {
    const { clerk } = people();
    const dossierId = await newDossier(clerk);
    const gone = await attach(clerk, dossierId, "photos");
    await save(clerk, dossierId, { photos: [gone.id] });
    await save(clerk, dossierId, { photos: [] });
    const one = await attach(clerk, dossierId, "photos");
    const two = await attach(clerk, dossierId, "photos");
    await save(clerk, dossierId, { photos: [one.id, two.id] });

    expect((await restoreErr(clerk, gone.id)).details).toMatchObject({ reason: "field_full" });
    expect((await files.fileRow(gone.id))?.isDeleted).toBe(true);
  });

  test("cannot put a file of a table row back", async () => {
    const { clerk } = people();
    const dossierId = await newDossier(clerk);
    const file = await attach(clerk, dossierId, "rows.scan");
    await save(clerk, dossierId, { rows: [{ scan: [file.id] }] });
    await save(clerk, dossierId, { rows: [] });

    expect(await listed(clerk, dossierId)).toMatchObject([
      { canRestore: false, restoreBlockedBy: "not_in_a_plain_field" },
    ]);
    expect((await restoreErr(clerk, file.id)).details).toMatchObject({
      reason: "not_in_a_plain_field",
    });
  });

  test("shows a locked record's file but does not restore it", async () => {
    const { clerk } = people();
    const { dossierId, file } = await removedCover(clerk);
    await save(clerk, dossierId, { isArchived: true });

    expect(await listed(clerk, dossierId)).toMatchObject([
      { canRestore: false, restoreBlockedBy: "locked" },
    ]);
    expect((await restoreErr(clerk, file.id)).code).toBe("record_locked");
    expect((await files.fileRow(file.id))?.isDeleted).toBe(true);
  });
});

describe("deleting a removed file for good", () => {
  test("only an account admin may, also by direct call", async () => {
    const { admin, clerk, platform } = people();
    const { file } = await removedCover(clerk);

    expect((await purgeErr(clerk, file.id)).httpStatus).toBe(403);
    expect((await purgeErr(platform, file.id)).httpStatus).toBe(403);
    expect((await purgeErr(admin, file.id, "   short   ")).httpStatus).toBe(400);
    expect(files.storage.keys()).toContain(file.storageKey);
    await purge(admin, file.id);
    expect(await files.fileRow(file.id)).toBeUndefined();
  });

  test("removes exactly that file and records who, when, where and why", async () => {
    const { admin, clerk } = people();
    const { dossierId, file } = await removedCover(clerk);
    const kept = await attach(clerk, dossierId, "cover");
    await save(clerk, dossierId, { cover: kept.id });

    await purge(admin, file.id);

    expect(await files.fileRow(file.id)).toBeUndefined();
    expect(files.storage.keys()).not.toContain(file.storageKey);
    expect(files.storage.keys()).not.toContain(file.derivativeKey);
    expect(files.storage.keys()).toContain(kept.storageKey);
    expect(files.storage.keys()).toContain(kept.derivativeKey);
    expect(await files.statuses(file.id, admin)).toEqual([404]);
    expect(await files.statuses(`${file.id}/deleted`, admin)).toEqual([404]);

    const events = (await purgeEvents()).filter((e) => e.payload["entityId"] === dossierId);
    expect(events.map((e) => e.payload)).toEqual([
      {
        entityType: "dossier",
        entityId: dossierId,
        fieldName: "cover",
        reason: REASON,
        purgedBy: admin.id,
        size: pngBytes().length,
        uploadedAt: expect.any(String),
        uploadedBy: clerk.id,
        removedAt: expect.any(String),
        removedBy: clerk.id,
      },
    ]);
    expect(events[0]).toHaveProperty("createdAt");
    expect(Bun.inspect(events)).not.toContain("lease-scan");
  });

  test("stores the reason only encrypted", async () => {
    const { admin } = people();
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    try {
      const { dossierId, file } = await removedCover(admin);
      await purge(admin, file.id);

      const events = (await purgeEvents()).filter((e) => e.payload["entityId"] === dossierId);
      expect(events).toHaveLength(1);
      expect(JSON.stringify(events[0]?.payload)).not.toContain(REASON);
    } finally {
      resetPiiSubjectKmsForTests();
    }
  });

  test("refuses a file that is not removed", async () => {
    const { admin } = people();
    const dossierId = await newDossier(admin);
    const file = await attach(admin, dossierId, "cover");
    await save(admin, dossierId, { cover: file.id });

    expect((await purgeErr(admin, file.id)).httpStatus).toBe(404);
    expect(files.storage.keys()).toContain(file.storageKey);
  });

  test("refuses a file another record still holds", async () => {
    const { admin } = people();
    const { file } = await removedCover(admin);
    const otherId = await newDossier(admin);
    await updateRowViaEventStore(
      files.stack.db,
      { table: dossierTable, entity: dossierEntity, entityName: dossierEntity.name },
      { id: otherId },
      { cover: file.id },
      { tenantId: admin.tenantId },
    );

    expect((await purgeErr(admin, file.id)).details).toMatchObject({
      reason: "file_still_in_use",
    });
    expect(files.storage.keys()).toContain(file.storageKey);
  });

  test("keeps the bytes when the log entry cannot be written", async () => {
    const { admin } = people();
    const { dossierId, file } = await removedCover(admin);
    // The reason is encrypted with the purger's key, so a key service outage fails the append.
    configurePiiSubjectKms(new UnreachableKms());
    try {
      expect((await purgeErr(admin, file.id)).httpStatus).toBeGreaterThanOrEqual(500);
    } finally {
      resetPiiSubjectKmsForTests();
    }

    expect(files.storage.keys()).toContain(file.storageKey);
    expect(await listed(admin, dossierId)).toMatchObject([{ id: file.id }]);
    expect((await purgeEvents()).filter((e) => e.payload["entityId"] === dossierId)).toEqual([]);
  });

  test("does not report success while the bytes are still there", async () => {
    const { admin } = people();
    const { dossierId, file } = await removedCover(admin);
    undeletable.add(file.storageKey);

    expect((await purgeErr(admin, file.id)).details).toMatchObject({ reason: "not_purged" });
    expect((await files.fileRow(file.id))?.isDeleted).toBe(true);
    expect((await purgeEvents()).filter((e) => e.payload["entityId"] === dossierId)).toEqual([]);

    undeletable.delete(file.storageKey);
    await purge(admin, file.id);
    expect(files.storage.keys()).not.toContain(file.storageKey);
  });
});

describe("a record that has to be kept", () => {
  const purgeAtOf = async (user: SessionUser, entityType: string, entityId: string) =>
    (
      await files.stack.http.queryOk<{ rows: DeletedFileEntry[] }>(
        DELETED_QUERY,
        { entityType, entityId },
        user,
      )
    ).rows[0]?.purgeAt;

  /** A cover taken out of its field 31 days ago, past the grace period. */
  async function expiredCover(
    admin: SessionUser,
    records: typeof dossiers,
    entityType: string,
    fieldName: string,
  ) {
    return writtenAt(Temporal.Now.instant().subtract({ hours: 31 * 24 }), async () => {
      const entityId = await records.create(admin, { label: "Lease" });
      const file = await files.uploaded(admin, pngFile(), { entityType, entityId, fieldName });
      await records.update(admin, entityId, { [fieldName]: file.id }, 1);
      await records.update(admin, entityId, { [fieldName]: null }, 2);
      return { entityId, file };
    });
  }

  test("keeps the removed file past the grace period, restorable and purgeable", async () => {
    const admin = userOf(["TenantAdmin"]);
    const held = await expiredCover(admin, contracts, "contract", "scan");
    const free = await expiredCover(admin, dossiers, "dossier", "cover");
    expect(await purgeAtOf(admin, "contract", held.entityId)).toBeNull();
    expect(await purgeAtOf(admin, "dossier", free.entityId)).not.toBeNull();

    await runJob(files.stack, SOFT_DELETE_CLEANUP_JOB);

    expect(await files.fileRow(free.file.id)).toBeUndefined();
    expect(files.storage.keys()).not.toContain(free.file.storageKey);
    expect((await files.fileRow(held.file.id))?.isDeleted).toBe(true);
    expect(files.storage.keys()).toContain(held.file.storageKey);

    await restore(admin, held.file.id);
    expect((await files.fileRow(held.file.id))?.isDeleted).toBe(false);

    await contracts.update(
      admin,
      held.entityId,
      { scan: null },
      Number((await contracts.detail(admin, held.entityId))["version"]),
    );
    await purge(admin, held.file.id);
    expect(files.storage.keys()).not.toContain(held.file.storageKey);
  });
});

describe("record title", () => {
  const titleOf = async (user: SessionUser, entityId: string) => {
    const file = await files.uploaded(user, pngFile("cover.png"), {
      entityType: "vault",
      entityId,
      fieldName: "cover",
    });
    const version = async () => Number((await vaults.detail(user, entityId))["version"]);
    await vaults.update(user, entityId, { cover: file.id }, await version());
    await vaults.update(user, entityId, { cover: null }, await version());
    return async (reader: SessionUser) =>
      (
        await files.stack.http.queryOk<{ recordTitle: string | null }>(
          DELETED_QUERY,
          { entityType: "vault", entityId },
          reader,
        )
      ).recordTitle;
  };

  test("names the record only to a caller who may read its label field", async () => {
    const { admin, clerk } = people();
    const read = await titleOf(admin, await vaults.create(admin, { label: "Lease" }));

    expect(await read(admin)).toBe("Lease");
    expect(await read(clerk)).toBeNull();
  });
});
