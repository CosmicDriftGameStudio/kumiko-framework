// The export of a person: everything about them from every tenant, nothing about anyone else,
// and the forget run later erases all of it.
import { expect, test } from "bun:test";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  EXT_USER_DATA,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Account } from "../../__tests__/account-stage.ts";
import { USER_STATUS } from "../../user/index.ts";
import { runUserExport } from "../run-user-export.ts";
import { dataRightsSuite, newTenantId } from "./data-rights-stage.ts";

const noteEntity = createEntity({
  name: "note",
  table: "read_export_notes",
  fields: {
    authorId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
    title: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});
const noteTable = buildEntityTable(noteEntity);
const noteExecutor = createEventStoreExecutor(noteTable, noteEntity, { entityName: "note" });
type Note = { readonly id: string; readonly authorId: string; readonly title: string };

/** Stands for the feature of an app that keeps something about a person. */
const notes = defineFeature("notes", (r) => {
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: r.entity(noteEntity),
    export: async ({ db, tenantId, userId: authorId }) => {
      const rows = await db.selectMany<Note>(noteTable, { tenantId, authorId });
      if (rows.length === 0) return null;
      return { entity: "note", rows: rows.map(({ title }) => ({ title })) };
    },
    delete: async ({ db, tenantId, userId: authorId }) => {
      for (const { id } of await db.selectMany<Note>(noteTable, { tenantId, authorId })) {
        await noteExecutor.forget({ id }, createSystemUser(tenantId), db);
      }
    },
  });
});

const store = createInMemoryFileProvider();
const suite = dataRightsSuite({
  fileStore: store,
  features: [notes],
});
const { stack, member, dueMember, rowOf, runForget, storedFile, storedFiles } = suite;

const written = (author: Account, tenantId: TenantId, title: string) =>
  seedRowViaEventStore(stack.db, noteTable, { tenantId, authorId: author.id, title });
const titlesOf = async (author: Account) =>
  (await selectMany<Note>(stack.db, noteTable, { authorId: author.id }))
    .map(({ title }) => title)
    .sort();

async function exportOf({ id: userId }: { readonly id: string }) {
  const { db, registry } = stack;
  const now = Temporal.Now.instant();
  const { tenants, ...bundle } = await runUserExport({ db, registry, userId, now });
  expect(bundle.generatedAt).toBe(now.toString());
  const sections = tenants.map(({ tenantId, entities }) => [
    tenantId,
    Object.fromEntries(entities.map(({ entity, rows }) => [entity, rows])),
  ]);
  return { userId: bundle.userId, fileRefs: bundle.fileRefs, ...Object.fromEntries(sections) };
}
const profileOf = async (user: Account) => {
  const { email, displayName } = await rowOf(user);
  return { id: user.id, email, displayName, locale: "de", emailVerified: true };
};

test("has profile, files and app data of all one's tenants and nothing of a colleague", async () => {
  const [tenantA, tenantB] = [newTenantId(), newTenantId()];
  const alice = await member({ tenants: [tenantA, tenantB] });
  const bob = await member({ tenants: [tenantA] });
  const fileOf = async (owner: Account, tenantId: TenantId, fileName: string) => {
    const { id, storageKey } = await storedFile(owner, tenantId, fileName);
    const zipPath = `files/${tenantId}/${id}-${fileName}`;
    return {
      row: {
        id,
        fileName,
        mimeType: "application/pdf",
        size: 4,
        insertedAt: expect.any(String),
      },
      ref: { fileRefId: id, storageKey, fileName, tenantId, zipPath },
    };
  };
  const inA = await fileOf(alice, tenantA, "alice-a.pdf");
  const inB = await fileOf(alice, tenantB, "alice-b.pdf");
  const bobs = await fileOf(bob, tenantA, "bob.pdf");
  await written(alice, tenantA, "alice in A");
  await written(alice, tenantB, "alice in B");
  await written(bob, tenantA, "bob in A");

  expect((await rowOf(alice)).passwordHash).toBe("hashed");
  const user = [await profileOf(alice)];
  expect(await exportOf(alice)).toEqual({
    userId: alice.id,
    fileRefs: expect.arrayContaining([inA.ref, inB.ref]),
    [tenantA]: { user, fileRef: [inA.row], note: [{ title: "alice in A" }] },
    [tenantB]: { user, fileRef: [inB.row], note: [{ title: "alice in B" }] },
  });
  expect((await exportOf(alice)).fileRefs).toHaveLength(2);
  expect(await exportOf(bob)).toEqual({
    userId: bob.id,
    fileRefs: [bobs.ref],
    [tenantA]: {
      user: [await profileOf(bob)],
      fileRef: [bobs.row],
      note: [{ title: "bob in A" }],
    },
  });
});

test("has the profile of an account without any tenant", async () => {
  const orphan = await member();
  const { userId, fileRefs, ...sections } = await exportOf(orphan);
  expect({ userId, fileRefs }).toEqual({ userId: orphan.id, fileRefs: [] });
  expect(Object.values(sections)).toEqual([{ user: [await profileOf(orphan)] }]);
});

test("is empty for an account that does not exist", async () => {
  const id: string = crypto.randomUUID();
  const { userId, fileRefs, ...sections } = await exportOf({ id });
  expect({ userId, fileRefs }).toEqual({ userId: id, fileRefs: [] });
  expect(Object.values(sections)).toStrictEqual([]);
});

test("everything it contains is erased later, in every tenant and for nobody else", async () => {
  const tenants = [newTenantId(), newTenantId()] as const;
  const [alice, bob] = [await dueMember({ tenants }), await member({ tenants: [tenants[0]] })];
  for (const tenantId of tenants) {
    await storedFile(alice, tenantId);
    await written(alice, tenantId, "alice");
  }
  const { id } = await storedFile(bob);
  await written(bob, bob.tenantId, "bob");
  expect(await titlesOf(alice)).toEqual(["alice", "alice"]);
  expect((await storedFiles()).filter(({ owner }) => owner === alice.id)).toHaveLength(2);

  const buildStorageProvider = suite.storageOf();
  expect(await runForget({ buildStorageProvider })).toMatchObject({
    errors: [],
    processedUserIds: [alice.id],
  });
  expect(await titlesOf(alice)).toEqual([]);
  expect(await titlesOf(bob)).toEqual(["bob"]);
  const { email, status } = await rowOf(alice);
  expect(status).toBe(USER_STATUS.Deleted);
  expect(email).toMatch(/^deleted-.*@anonymized\.invalid$/);
  expect(await storedFiles()).toEqual([{ id, owner: bob.id, isDeleted: false }]);
});
