// Removed files of a record: listing, viewing, restoring and deleting them for good ahead of the
// retention period.

import { describe, expect, test } from "bun:test";
import {
  colleagueOf,
  updateRowViaEventStore,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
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
import { eventsTable } from "../../event-store/index.ts";
import type { DeletedFileEntry } from "../index.ts";
import { deriveKey } from "../index.ts";
import { filesStage, pngBytes, pngFile, requiredText, storageWithOutages } from "./files-stage.ts";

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
    secret: createFileField({ access: { read: ["TenantAdmin"] } }),
  },
  lockedWhen: { field: "isArchived", eq: true },
});
const dossierTable = buildEntityTable(dossierEntity);

const { undeletable, provider } = storageWithOutages();
const files = filesStage({
  features: [
    defineFeature("dossiers", (r) => {
      r.crud(dossierEntity, {
        write: { access: { roles: ["Clerk", "TenantAdmin", "Admin"] } },
        read: { access: { roles: ["Clerk", "Reader", "TenantAdmin", "Admin", "SystemAdmin"] } },
      });
    }),
    defineFeature("user", () => ({
      resolveUserDisplayNames: async (_db: unknown, ids: readonly string[]) =>
        new Map(ids.map((id) => [id, `name of ${id}`])),
    })),
  ],
  routes: {
    accessGuard: ({ fileRef }) => (fileRef.fileName === "guarded.png" ? "deny" : "allow"),
  },
  provider,
});
const dossiers = files.records("dossiers", "dossier");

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

  test("hides the file of a field the caller may not read", async () => {
    const { admin, clerk } = people();
    const dossierId = await newDossier(admin);
    const file = await attach(admin, dossierId, "secret");
    await save(admin, dossierId, { secret: file.id });
    await save(admin, dossierId, { secret: null });

    expect(await listed(clerk, dossierId)).toEqual([]);
    expect(await files.statuses(`${file.id}/deleted`, clerk)).toEqual([404]);
    expect(await listed(admin, dossierId)).toMatchObject([{ id: file.id }]);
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
      },
    ]);
    expect(events[0]).toHaveProperty("createdAt");
    expect(Bun.inspect(events)).not.toContain("lease-scan");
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
