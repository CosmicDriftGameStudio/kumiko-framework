// forget-subject also removes the files bound to the subject: bytes, derivatives and file_refs
// rows behind its personal file fields. The entity row stays; a failure rolls the forget back.

import { beforeEach, describe, expect, test } from "bun:test";
import { executeRawQuery, fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { variantSuffix } from "@cosmicdrift/kumiko-framework/derivatives";
import {
  createEntity,
  createFileField,
  createFilesField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  bindPendingFileRef,
  createFilesFeature,
  createInMemoryFileProvider,
  deriveKey,
  type FileStorageProvider,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import {
  buildMultipartBody,
  colleagueOf,
  patchFileInstanceofForBunTest,
  updateRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { PURGE_CANDIDATE_PAGE_SIZE } from "../../shared/purge-files-reaching-subject.ts";
import { dpo, forgetSuite, forgotten, recordSubject, userSubject } from "./forget-stage.ts";

const INTAKE_FORM = "ff-probe:screen:intake-form";
const access = { roles: ["Admin", "DataProtectionOfficer"] };

const label = () => createTextField({ required: true, personal: false, reason: "test_fixture" });
const ownedFields = () => ({
  ownerId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
  contract: createFileField({ personal: { of: "ownerId" } }),
});

const entities = {
  // passport and scans belong to the row's own subject; cover is deliberately not personal.
  dossier: createEntity({
    name: "dossier",
    table: "read_ff_dossier",
    fields: {
      label: label(),
      passport: createFileField({ personal: { of: "id" } }),
      scans: createFilesField({ personal: { of: "id" } }),
      cover: createFileField(),
    },
  }),
  "owned-doc": createEntity({ name: "owned-doc", fields: ownedFields() }),
  // A soft-deleted row keeps holding its file until it is forgotten for good.
  "soft-owned-doc": createEntity({
    name: "soft-owned-doc",
    softDelete: true,
    fields: ownedFields(),
  }),
  keeper: createEntity({
    name: "keeper",
    fields: { label: label(), attachment: createFileField() },
  }),
};

const probe = defineFeature("ff-probe", (r) => {
  for (const entity of Object.values(entities)) {
    r.crud(entity, { write: { access }, read: { access } });
  }
  r.screen({
    id: "intake-form",
    type: "actionForm",
    dormant: true,
    handler: "ff-probe:write:dossier:create",
    fields: { attachments: createFilesField() },
    layout: { sections: [{ fields: ["attachments"] }] },
  });
  // What an actionForm handler does with a kept upload: move it onto the non-personal cover.
  r.writeHandler({
    name: "keep-as-cover",
    schema: z.object({ fileRefId: z.string(), entityId: z.string() }),
    access,
    handler: async (event, ctx) => {
      const outcome = await bindPendingFileRef({
        fileRefId: event.payload.fileRefId,
        entityName: INTAKE_FORM,
        fieldName: "attachments",
        entityId: event.payload.entityId,
        bindTo: { entityName: "dossier", fieldName: "cover" },
        registry: ctx.registry,
        user: event.user,
        db: ctx.db,
      });
      return { isSuccess: true as const, data: { outcome } };
    },
  });
});

const memory = createInMemoryFileProvider();
let deleteFails: (key: string) => boolean = () => false;
const flakyProvider: FileStorageProvider = {
  ...memory,
  delete: async (key) => {
    if (deleteFails(key)) throw new Error("AccessDenied");
    return memory.delete(key);
  },
};

patchFileInstanceofForBunTest();
const suite = forgetSuite({
  probe,
  features: [createFilesFeature()],
  files: { storageProvider: flakyProvider },
});
const { auditTrail, create, detail, forget, refusal, stack } = suite;

beforeEach(() => {
  memory.clear();
  deleteFails = () => false;
});

const uploader = colleagueOf(dpo, ["Admin"]);
const owner = userSubject(crypto.randomUUID());
const otherOwner = userSubject(crypto.randomUUID());

type StoredFile = { readonly id: string; readonly key: string };

const fileRef = (id: string) => fetchOne<{ storageKey: string }>(stack.db, fileRefsTable, { id });

async function upload(form: Record<string, string>, as = uploader): Promise<StoredFile> {
  const formData = new FormData();
  for (const [name, value] of Object.entries(form)) formData.append(name, value);
  const pdf = new File([Buffer.from("%PDF-1.4 minimal")], "doc.pdf", { type: "application/pdf" });
  formData.append("file", pdf);
  const { body, contentType } = await buildMultipartBody(formData);
  const token = await stack.jwt.sign(as);
  const response = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType },
    body,
  });
  expect(response.status).toBe(201);
  const { id }: { id: string } = await response.json();
  return { id, key: String((await fileRef(id))?.storageKey) };
}

const uploadContract = (as = uploader) =>
  upload({ entityType: "owned-doc", fieldName: "contract" }, as);

async function stateOf({ id, key }: StoredFile): Promise<string> {
  const bytes = await memory.exists(key);
  const row = Boolean(await fileRef(id));
  if (bytes && row) return "kept";
  if (bytes) return "bytes without row";
  return row ? "row without bytes" : "gone";
}

const statesOf = async (files: Readonly<Record<string, StoredFile>>) =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(files).map(async ([name, file]) => [name, await stateOf(file)] as const),
    ),
  );

/** Points a stored row at another file, which its own save would refuse as already bound. */
const repoint = (entityName: keyof typeof entities, id: string, changes: object) =>
  updateRowViaEventStore(
    stack.db,
    { table: suite.tableOf(entityName), entity: entities[entityName], entityName },
    { id },
    { ...changes },
    { tenantId: dpo.tenantId },
  );

describe("forget-subject for a record removes its files", () => {
  async function seedDossier() {
    const uploadTo = (fieldName: string) => upload({ entityType: "dossier", fieldName }, dpo);
    const [passport, scan, cover] = [
      await uploadTo("passport"),
      await uploadTo("scans"),
      await uploadTo("cover"),
    ];
    const id = await create("dossier", {
      label: "dossier",
      passport: passport.id,
      scans: [scan.id],
      cover: cover.id,
    });
    const thumb = {
      id: passport.id,
      key: deriveKey(passport.key, variantSuffix("thumb", { maxEdge: 256 })),
    };
    await memory.write(thumb.key, new Uint8Array([9]), "image/jpeg");
    return { id, subject: recordSubject("dossier", id), files: { passport, thumb, scan, cover } };
  }

  const ALL_KEPT = { passport: "kept", thumb: "kept", scan: "kept", cover: "kept" };
  // The cover field is not tied to the subject: that file belongs to the record, not its person.
  const PERSONAL_GONE = { passport: "gone", thumb: "gone", scan: "gone", cover: "kept" };

  test("personal files and derivatives go; the cover, the row and other records stay", async () => {
    const target = await seedDossier();
    const other = await seedDossier();

    const subjectKey = await forget(target.subject);

    expect(subjectKey).toBe(`record:dossier:${target.id}`);
    expect(await statesOf(target.files)).toEqual(PERSONAL_GONE);
    expect(await statesOf(other.files)).toEqual(ALL_KEPT);
    expect(await auditTrail()).toEqual([forgotten(subjectKey)]);
    expect((await detail("dossier", target.id))["id"]).toBe(target.id);
  });

  test("a file that another live record also holds stays and is bound to that record", async () => {
    const { subject, files } = await seedDossier();
    const attachment = await upload({ entityType: "keeper", fieldName: "attachment" }, dpo);
    const keeperId = await create("keeper", { label: "keeper", attachment: attachment.id });
    await repoint("keeper", keeperId, { attachment: files.passport.id });

    await forget(subject);

    expect(await stateOf(files.passport)).toBe("kept");
    expect(await fileRef(files.passport.id)).toMatchObject({
      entityType: "keeper",
      entityId: keeperId,
      fieldName: "attachment",
    });
  });

  test("the record still saves, with or without the purged files sent back", async () => {
    const { id, subject, files } = await seedDossier();
    await forget(subject);
    expect(await stateOf(files.passport)).toBe("gone");

    for (const changes of [
      { label: "renamed" },
      { label: "renamed again", passport: files.passport.id, scans: [files.scan.id] },
    ]) {
      const version = Number((await detail("dossier", id))["version"]);
      expect((await suite.update("dossier", id, version, changes)).status).toBe(200);
      expect((await detail("dossier", id))["label"]).toBe(changes.label);
    }
  });

  test("a storage error keeps everything and records nothing; a retry finishes", async () => {
    const { subject, files } = await seedDossier();
    deleteFails = () => true;

    expect(await refusal(subject)).toStartWith("50");
    expect(await statesOf(files)).toEqual(ALL_KEPT);
    expect(await auditTrail()).toEqual([]);

    deleteFails = () => false;
    const subjectKey = await forget(subject);
    expect(await statesOf(files)).toEqual(PERSONAL_GONE);
    expect(await auditTrail()).toEqual([forgotten(subjectKey)]);
  });

  test("a failing lookup of the row's owner fails the forget and records nothing", async () => {
    const { subject, files } = await seedDossier();
    // The lookup reads tenant_id; a missing column stands in for any database error there.
    const renameColumn = (from: string, to: string) =>
      executeRawQuery(
        stack.db,
        `ALTER TABLE "read_ff_dossier" RENAME COLUMN "${from}" TO "${to}"`,
        [],
      );
    await renameColumn("tenant_id", "tenant_id_moved");
    try {
      expect(await refusal(subject)).toStartWith("50");
    } finally {
      await renameColumn("tenant_id_moved", "tenant_id");
    }

    expect(await auditTrail()).toEqual([]);
    expect(await statesOf(files)).toEqual(ALL_KEPT);
  });
});

describe("forget-subject for a user removes the files they own or never bound", () => {
  const forgetUploader = () => forget(userSubject(uploader.id));

  const createOwned = (
    { userId: ownerId }: typeof owner,
    contract: StoredFile,
    entity = "owned-doc",
  ) => create(entity, { ownerId, contract: contract.id }, uploader);

  test("a file someone else uploaded for the user goes, files of other users stay", async () => {
    const files = { own: await uploadContract(), other: await uploadContract() };
    await createOwned(owner, files.own);
    await createOwned(otherOwner, files.other);

    await forget(owner);

    expect(await statesOf(files)).toEqual({ own: "gone", other: "kept" });
  });

  test("uploads the user never bound go; everything in use or of others stays", async () => {
    const formUpload = () => upload({ fieldName: "attachments", actionForm: INTAKE_FORM });
    const files = {
      pending: await uploadContract(),
      pendingOfDpo: await uploadContract(dpo),
      bound: await uploadContract(),
      // No entity field as origin, like a config logo or a server-made file: not a pending upload.
      withoutOrigin: await upload({}),
      namedByRow: await uploadContract(),
      pendingInForm: await formUpload(),
      movedFromForm: await formUpload(),
    };
    await createOwned(otherOwner, files.bound);
    await createOwned(otherOwner, files.namedByRow);
    await updateRowViaEventStore(
      stack.db,
      { table: fileRefsTable, entity: fileRefEntity, entityName: "fileRef" },
      { id: files.namedByRow.id },
      { entityId: null },
      { tenantId: dpo.tenantId },
    );
    await stack.http.writeOk(
      "ff-probe:write:keep-as-cover",
      { fileRefId: files.movedFromForm.id, entityId: crypto.randomUUID() },
      uploader,
    );

    await forgetUploader();

    expect(await statesOf(files)).toEqual({
      pending: "gone",
      pendingOfDpo: "kept",
      bound: "kept",
      withoutOrigin: "kept",
      namedByRow: "kept",
      pendingInForm: "gone",
      movedFromForm: "kept",
    });
  });

  test("one pending upload that cannot be deleted does not keep the others", async () => {
    const files = {
      stuck: await uploadContract(),
      second: await uploadContract(),
      third: await uploadContract(),
    };
    deleteFails = (key) => key === files.stuck.key;

    expect(await refusal(userSubject(uploader.id))).toStartWith("50");
    expect(await statesOf(files)).toEqual({
      stuck: "kept",
      second: "row without bytes",
      third: "row without bytes",
    });

    deleteFails = () => false;
    await forgetUploader();
    expect(await statesOf(files)).toEqual({ stuck: "gone", second: "gone", third: "gone" });
  });

  test("a user with more records than one candidate page loses every file", async () => {
    const files: StoredFile[] = [];
    while (files.length < PURGE_CANDIDATE_PAGE_SIZE + 5) {
      const batch = await Promise.all(Array.from({ length: 25 }, () => uploadContract()));
      await Promise.all(batch.map((file) => createOwned(owner, file)));
      files.push(...batch);
    }

    await forget(owner);

    expect(new Set(await Promise.all(files.map(stateOf)))).toEqual(new Set(["gone"]));
  });

  /** Two records holding the same file; the second belongs to `secondOwner`. */
  async function shareFile(secondOwner: typeof owner, entity: "owned-doc" | "soft-owned-doc") {
    const uploadTo = () => upload({ entityType: entity, fieldName: "contract" });
    const shared = await uploadTo();
    await createOwned(owner, shared, entity);
    const secondId = await createOwned(secondOwner, await uploadTo(), entity);
    await repoint(entity, secondId, { contract: shared.id });
    return { shared, secondId };
  }

  test("a file held by two records of the user goes, also if one is soft-deleted", async () => {
    const live = await shareFile(owner, "owned-doc");
    const deleted = await shareFile(owner, "soft-owned-doc");
    const response = await suite.delete("soft-owned-doc", deleted.secondId, uploader);
    expect(response.status).toBe(200);

    await forget(owner);

    expect(await statesOf({ live: live.shared, deleted: deleted.shared })).toEqual({
      live: "gone",
      deleted: "gone",
    });
  });

  test("a file also held by another user's record stays and is bound to that record", async () => {
    const { shared, secondId } = await shareFile(otherOwner, "owned-doc");

    await forget(owner);

    expect(await stateOf(shared)).toBe("kept");
    expect(await fileRef(shared.id)).toMatchObject({
      entityType: "owned-doc",
      entityId: secondId,
      fieldName: "contract",
    });
  });
});
