// The account of a person and the files they uploaded: what the export shows, what a forget
// removes, and which files only lose their uploader because they are not about that person.
// When a forget is due is the cleanup job's business and tested with it.

import { describe, expect, test } from "bun:test";
import { isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import {
  buildEntityTable,
  createEventStoreExecutor,
  createTenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import { variantSuffix } from "@cosmicdrift/kumiko-framework/derivatives";
import {
  createEntity,
  createFileField,
  createFilesField,
  createImageField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createInMemoryFileProvider,
  deriveKey,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import {
  buildMultipartBody,
  deleteRowViaEventStore,
  patchFileInstanceofForBunTest,
  probeWriteHandler,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  USER_ANONYMIZED_DISPLAY_NAME,
  USER_DELETED_DISPLAY_NAME,
  USER_STATUS,
  userEntity,
  userTable,
} from "../../user/index.ts";
import { fileRefDeleteHook, fileRefExportHook, userDeleteHook, userExportHook } from "../index.ts";
import { hooksSuite, newPerson, type Person, peopleAround } from "./hooks-stage.ts";

// One field per kind of personal annotation, and one without any.
const vehicleEntity = createEntity({
  name: "vehicle",
  fields: {
    dealerPhoto: createImageField({ personal: false, reason: "dealer_business_data_test_fixture" }),
    driverSelfie: createImageField({ personal: "self" }),
    unannotatedDoc: createFileField(),
    ownerId: createTextField({ personal: false, reason: "owner_id_test_fixture" }),
    ownerPhoto: createImageField({ personal: { of: "ownerId", whenAbsent: "tenant" } }),
    recordPhoto: createImageField({ personal: { of: "id" } }),
    tenantLogo: createImageField({ personal: "tenant" }),
    subjectPhoto: createImageField({ personal: "ref" }),
  },
});
const documentEntity = createEntity({
  name: "document",
  fields: {
    authorId: createTextField({ personal: false, reason: "author_id_test_fixture" }),
    notes: createTextField({ personal: { of: "authorId" }, find: "none" }),
    attachment: createFileField({ personal: { of: "authorId" } }),
    selfie: createImageField({ personal: "self" }),
  },
});
const documentsTable = buildEntityTable(documentEntity);

const fileFields = defineFeature("file-fields", (r) => {
  r.entity(vehicleEntity);
  const access = { roles: ["TenantAdmin"] };
  r.crud(documentEntity, { write: { access }, read: { access } });
  r.writeHandler(probeWriteHandler("submit-intake", z.object({}), async () => ({})));
  r.screen({
    id: "intake-form",
    type: "actionForm",
    dormant: true,
    handler: "file-fields:write:submit-intake",
    fields: { attachments: createFilesField() },
    layout: { sections: [{ fields: ["attachments"] }] },
  });
});

const store = createInMemoryFileProvider();
const { stack, hookContext, rows, storedAccount } = hooksSuite(() => [fileFields], {
  files: { storageProvider: store },
});

describe("the account", () => {
  const accountOf = ({ id }: Person) => rows(userTable, { id });
  const anonymousAddress = expect.stringMatching(/^[^@]+@anonymized\.invalid$/);
  const DELETED = {
    email: anonymousAddress,
    displayName: USER_DELETED_DISPLAY_NAME,
    passwordHash: null,
    status: USER_STATUS.Deleted,
    deletedAt: expect.anything(),
  };
  const ANONYMIZED = {
    email: anonymousAddress,
    displayName: USER_ANONYMIZED_DISPLAY_NAME,
    status: USER_STATUS.Active,
    deletedAt: null,
  };

  test("is exported as a profile, without password hash, roles and status", async () => {
    const person = newPerson();
    const email = await storedAccount(person);
    const profile = { displayName: "Max Member", locale: "de", emailVerified: true };
    expect(await userExportHook(hookContext(person))).toEqual({
      entity: "user",
      rows: [{ id: person.id, email, ...profile }],
    });
    expect(await userExportHook(hookContext(newPerson()))).toBeNull();
  });

  test("is deleted without name, address and password, a second time without effect", async () => {
    const person = newPerson();
    await storedAccount(person);
    await userDeleteHook(hookContext(person), "delete");
    const deleted = await accountOf(person);
    expect(deleted).toMatchObject([DELETED]);

    await userDeleteHook(hookContext(person), "delete");
    const [again] = await accountOf(person);
    expect(again).toMatchObject({ ...DELETED, email: deleted[0]?.["email"] });
  });

  test("stays active when anonymized, without name and address", async () => {
    const person = newPerson();
    await storedAccount(person);
    await userDeleteHook(hookContext(person), "anonymize");
    expect(await accountOf(person)).toMatchObject([ANONYMIZED]);
  });

  test.each(["delete", "anonymize"] as const)("%s reaches one in the trash", async (strategy) => {
    const person = newPerson();
    await storedAccount(person);
    const accounts = { table: userTable, entity: userEntity, entityName: "user" };
    await deleteRowViaEventStore(stack.db, accounts, { id: person.id });
    await userDeleteHook(hookContext(person), strategy);
    expect(await accountOf(person)).toMatchObject([{ email: anonymousAddress }]);
  });
});

type UploadedFile = {
  readonly fileName?: string;
  readonly storageKey?: string;
  readonly entityType?: string;
  readonly entityId?: string;
  readonly fieldName?: string;
};
const files = createEventStoreExecutor(fileRefsTable, fileRefEntity, { entityName: "fileRef" });

/** A file row uploaded by the person; returns what is left of it: nothing, or its uploader. */
async function uploaded({ id: userId, tenantId }: Person, file: UploadedFile = {}) {
  const id: string = crypto.randomUUID();
  const row = { id, storageKey: `storage/${id}`, fileName: "photo.jpg", ...file };
  const db = createTenantDb({ db: stack.db, tenantId, mode: "tenant" });
  const uploader = { id: userId, tenantId, roles: [] };
  const created = await files.create({ mimeType: "image/jpeg", size: 1024, ...row }, uploader, db);
  if (!created.isSuccess) throw new Error(`file not stored: ${created.error.code}`);
  const left = async () =>
    (await rows(fileRefsTable, { id })).map(({ insertedById, isDeleted }) => ({
      uploader: insertedById,
      isDeleted,
    }));
  return { id, left };
}

type LeftOver = { uploader: unknown; isDeleted: unknown }[];
const GONE: LeftOver = [];
const WITHOUT_UPLOADER: LeftOver = [{ uploader: null, isDeleted: false }];
const forgetFiles = (person: Person, strategy: "delete" | "anonymize" = "delete") =>
  fileRefDeleteHook({ ...hookContext(person), buildStorageProvider: async () => store }, strategy);

describe("the files a person uploaded", () => {
  test("are exported with what the archive needs to fetch them", async () => {
    const { person, colleague } = peopleAround();
    await uploaded(colleague, { fileName: "not-yours.pdf" });
    const { id: fileRefId } = await uploaded(person, { fileName: "cv.pdf", storageKey: "s/cv" });
    await uploaded(person, { fileName: "letter.pdf" });

    const result = await fileRefExportHook(hookContext(person));
    expect(result?.entity).toBe("fileRef");
    const names = result?.rows.map(({ fileName }) => fileName).sort();
    expect(names).toEqual(["cv.pdf", "letter.pdf"]);
    expect(result?.fileRefs).toHaveLength(2);
    expect(result?.fileRefs).toContainEqual({ fileRefId, fileName: "cv.pdf", storageKey: "s/cv" });
    expect(await fileRefExportHook(hookContext(newPerson()))).toBeNull();
  });

  test("are deleted in this tenant only, a second time without effect", async () => {
    const { person, colleague, elsewhere } = peopleAround();
    const own = [await uploaded(person), await uploaded(person)];
    const others = await uploaded(colleague);
    const abroad = await uploaded(elsewhere);

    for (const _attempt of ["first", "second"]) {
      await forgetFiles(person);
      for (const { left } of own) expect(await left()).toEqual(GONE);
      expect(await others.left()).toEqual([{ uploader: colleague.id, isDeleted: false }]);
      expect(await abroad.left()).toEqual([{ uploader: person.id, isDeleted: false }]);
    }
  });

  test("stay without their uploader when anonymized", async () => {
    const person = newPerson();
    const { left } = await uploaded(person);
    await forgetFiles(person, "anonymize");
    expect(await left()).toEqual(WITHOUT_UPLOADER);
  });

  const onVehicle = (fieldName: string) => ({ entityType: "vehicle", entityId: "1", fieldName });
  const intake = { entityType: "file-fields:screen:intake-form", fieldName: "attachments" };
  const unknownEntity = { entityType: "no-such-entity", entityId: "1", fieldName: "somefield" };

  // Whose data a file is says the annotation of its field, not who uploaded it.
  test.each<[string, UploadedFile, LeftOver]>([
    ["in a field about the uploader", onVehicle("driverSelfie"), GONE],
    ["in a field about the owner of the record", onVehicle("ownerPhoto"), GONE],
    ["in a field about the record's own subject", onVehicle("recordPhoto"), GONE],
    ["attached to nothing", {}, GONE],
    ["waiting in a form that was never sent", intake, GONE],
    ["in a field of business data", onVehicle("dealerPhoto"), WITHOUT_UPLOADER],
    ["in a field without annotation", onVehicle("unannotatedDoc"), WITHOUT_UPLOADER],
    ["in a field about the tenant", onVehicle("tenantLogo"), WITHOUT_UPLOADER],
    ["in a field that refers to a subject", onVehicle("subjectPhoto"), WITHOUT_UPLOADER],
    ["of an entity that no longer exists", unknownEntity, WITHOUT_UPLOADER],
    ["of an entity, no field known", { entityType: "vehicle", entityId: "1" }, WITHOUT_UPLOADER],
    ["of a field, no entity known", { fieldName: "dealerPhoto" }, WITHOUT_UPLOADER],
  ])("%s", async (_place, file, expected) => {
    const person = newPerson();
    const { left } = await uploaded(person, file);
    await forgetFiles(person);
    expect(await left()).toEqual(expected);
  });

  test.each(["delete", "anonymize"] as const)(
    "%s takes the uploader off a business file in the trash, which stays there",
    async (strategy) => {
      const person = newPerson();
      const { id, left } = await uploaded(person, onVehicle("dealerPhoto"));
      const fileRefs = { table: fileRefsTable, entity: fileRefEntity, entityName: "fileRef" };
      const { tenantId } = person;
      await deleteRowViaEventStore(stack.db, fileRefs, { id }, { tenantId });
      expect(await left()).toEqual([{ uploader: person.id, isDeleted: true }]);
      await forgetFiles(person, strategy);
      expect(await left()).toEqual([{ uploader: null, isDeleted: true }]);
    },
  );
});

describe("the stored bytes", () => {
  /** An original with a derived size; the png differs in its extension only and is another file. */
  async function storedPhoto(person: Person) {
    const name = `photos/${crypto.randomUUID()}`;
    const original = `${name}.jpg`;
    const derived = deriveKey(original, variantSuffix("thumb", { maxEdge: 256 }));
    const keys = [original, derived, `${name}.png`];
    for (const key of keys) await store.write(key, new Uint8Array([1]));
    const { left } = await uploaded(person, { storageKey: original });
    return { left, stored: () => Promise.all(keys.map((key) => store.exists(key))) };
  }
  const forgetWith = (person: Person, provider: typeof store, strategy: "delete" | "anonymize") =>
    fileRefDeleteHook(
      { ...hookContext(person), buildStorageProvider: async () => provider },
      strategy,
    );

  test("of the original and everything derived from it are deleted, nothing else", async () => {
    const person = newPerson();
    const { left, stored } = await storedPhoto(person);
    await forgetWith(person, store, "delete");
    expect(await stored()).toEqual([false, false, true]);
    expect(await left()).toEqual(GONE);
  });

  test("all stay when the file is anonymized", async () => {
    const person = newPerson();
    const { stored } = await storedPhoto(person);
    await forgetWith(person, store, "anonymize");
    expect(await stored()).toEqual([true, true, true]);
  });

  test("without a store, rows and bytes stay and the hook says so", async () => {
    const person = newPerson();
    const { left, stored } = await storedPhoto(person);

    const result = await fileRefDeleteHook(hookContext(person), "delete");

    expect(result).toEqual({ status: "incomplete", reason: "missing_file_storage" });
    expect(await left()).toEqual([{ uploader: person.id, isDeleted: false }]);
    expect(await stored()).toEqual([true, true, true]);
  });

  test("a store that may not be listed is named as the reason of the failure", async () => {
    const person = newPerson();
    await storedPhoto(person);
    const list = () => Promise.reject(new Error("AccessDenied"));
    await expect(forgetWith(person, { ...store, list }, "delete")).rejects.toThrow(
      /list permission/,
    );
  });

  describe("with a key per person", () => {
    subjectKeysForEachTest();
    patchFileInstanceofForBunTest();

    test("a personal file field keeps the plain file id, and its bytes are forgotten", async () => {
      const admin = userOfNewTenant();
      const token = await stack.jwt.sign(admin);
      async function upload(fieldName: string, name: string, type: string, bytes: BlobPart) {
        const form = new FormData();
        form.append("entityType", "document");
        form.append("fieldName", fieldName);
        form.append("file", new File([bytes], name, { type }));
        const { body, contentType } = await buildMultipartBody(form);
        const headers = { Authorization: `Bearer ${token}`, "Content-Type": contentType };
        const request = { method: "POST", headers, body };
        const response = await stack.app.request("/api/files", request);
        expect(response.status).toBe(201);
        const { id }: { id: string } = await response.json();
        return id;
      }
      const pdf = "%PDF-1.4 minimal";
      const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array(10).fill(0)]);
      const attachment = await upload("attachment", "doc.pdf", "application/pdf", pdf);
      const selfie = await upload("selfie", "me.jpg", "image/jpeg", jpeg);
      const fields = { authorId: admin.id, notes: "secret note", attachment, selfie };
      const create = "file-fields:write:document:create";
      const { id } = await stack.http.writeOk<{ id: string }>(create, fields, admin);

      const [raw] = await rows(documentsTable, { id });
      expect(raw).toMatchObject({ attachment, selfie });
      expect(isPiiCiphertext(raw?.["notes"])).toBe(true);
      expect(
        await stack.http.queryOk("file-fields:query:document:detail", { id }, admin),
      ).toMatchObject({ attachment, selfie, notes: "secret note" });

      const uploads = () => rows(fileRefsTable, { insertedById: admin.id });
      const bound = await uploads();
      expect(bound.map(({ entityId }) => entityId)).toEqual([id, id]);
      const stored = () =>
        Promise.all(bound.map(({ storageKey }) => store.exists(String(storageKey))));
      expect(await stored()).toEqual([true, true]);

      await forgetWith(admin, store, "delete");
      expect(await stored()).toEqual([false, false]);
      expect(await uploads()).toEqual([]);
    });
  });
});
