// Files of a forgotten user: the bytes go with the row, and never only one of them.
import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createFileField,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { Account } from "../../__tests__/account-stage.ts";
import { USER_STATUS } from "../../user/index.ts";
import { UserDataRightsHandlers } from "../web/constants.ts";
import { dataRightsSuite, newTenantId } from "./data-rights-stage.ts";

patchFileInstanceofForBunTest();
const uploaders = { access: { roles: ["Member"] } };
const contract = createEntity({
  name: "contract",
  table: "read_forget_files_contracts",
  fields: {
    ownerId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
    document: createFileField({ personal: { of: "ownerId" } }),
  },
});
const contracts = defineFeature("forget-files", (r) => {
  r.entity(contract);
  r.writeHandler(defineEntityCreateHandler("contract", contract, uploaders));
});

const store = createInMemoryFileProvider();
let storageDown = false;
const fileStore = {
  ...store,
  async delete(key: string) {
    if (storageDown) throw new Error("storage unavailable (test)");
    await store.delete(key);
  },
};
const suite = dataRightsSuite({
  fileStore,
  files: { storageProvider: fileStore },
  features: [contracts],
});
const { stack, dueMember, statusOf, storedFile, storedFiles, anonymizeOnForget } = suite;
beforeEach(() => {
  storageDown = false;
});

const forget = () => suite.runForget({ buildStorageProvider: suite.storageOf() });
type Outcome = Pick<Awaited<ReturnType<typeof forget>>, "processedUserIds" | "errors">;
const { runForgetCleanup } = UserDataRightsHandlers;
// Its handler runs in a transaction, so each user needs a savepoint instead of a transaction.
const forgetByCommand = () =>
  stack.http.writeOk<Outcome>(runForgetCleanup, {}, TestUsers.systemAdmin);

async function uploaded(
  { app, jwt }: TestStack,
  as: SessionUser,
  target: Readonly<Record<string, string>> = {},
): Promise<{ id: string; storageKey: string }> {
  const form = new FormData();
  for (const [name, value] of Object.entries(target)) form.append(name, value);
  const pdf = Buffer.from("%PDF-1.4 minimal");
  form.append("file", new File([pdf], "contract.pdf", { type: "application/pdf" }));
  const { body, contentType } = await buildMultipartBody(form);
  const headers = {
    Authorization: `Bearer ${await jwt.sign(as)}`,
    "Content-Type": contentType,
  };
  const response = await app.request("/api/files", { method: "POST", headers, body });
  expect(response.status).toBe(201);
  return response.json();
}

/** Uploaded by a colleague of the owner and bound by saving the contract. */
async function storedContract(owner: Account) {
  const colleague = { ...userOfNewTenant(["Member"]), tenantId: owner.tenantId };
  const target = { entityType: "contract", fieldName: "document" };
  const { id } = await uploaded(stack, colleague, target);
  const row = { ownerId: owner.id, document: id };
  await stack.http.writeOk("forget-files:write:contract:create", row, colleague);
  const [file] = await selectMany<{ storageKey: string; entityId: string | null }>(
    stack.db,
    fileRefsTable,
    { id },
  );
  if (!file?.entityId) throw new Error("the contract did not take the file");
  return { id, storageKey: file.storageKey };
}

type StoredFile = Awaited<ReturnType<typeof storedFile>>;
async function left(files: readonly StoredFile[]) {
  const rows = (await storedFiles()).map(({ id }) => id);
  return Promise.all(
    files.map(async ({ id, storageKey }) => ({
      row: rows.includes(id),
      bytes: await store.exists(storageKey),
    })),
  );
}
const COMPLETE = { row: true, bytes: true };
const GONE = { row: false, bytes: false };

const waysToOwn = [
  [
    "uploaded files",
    (owner: Account) => storedFile(owner),
    { entityName: "fileRef", cause: "[user-data-rights-defaults:fileRef]" },
  ],
  [
    "files of the user's contracts",
    storedContract,
    { entityName: "contract", cause: "file_delete_failed while purging files" },
  ],
] as const;

describe.each(waysToOwn)("%s", (_case, storeFor, { entityName, cause }) => {
  test("all go; those of others stay, also in the same tenant", async () => {
    const alice = await dueMember();
    const files = [
      await storeFor(alice),
      await storeFor(alice),
      await storeFor(alice),
      await storeFor(await suite.member({ tenants: [alice.tenantId] })),
      await storeFor(await suite.member({ tenants: [newTenantId()] })),
    ];
    expect(await left(files)).toEqual(files.map(() => COMPLETE));
    expect((await forget()).processedUserIds).toEqual([alice.id]);
    expect(await left(files)).toEqual([GONE, GONE, GONE, COMPLETE, COMPLETE]);
  });

  test.each([
    ["called directly", forget],
    ["by the admin's command", forgetByCommand],
  ])("storage down: all stays until the next run, %s", async (_way, run) => {
    const alice = await dueMember();
    const file = await storeFor(alice);
    storageDown = true;
    const { processedUserIds, errors } = await run();
    expect(processedUserIds).toEqual([]);
    expect(errors).toMatchObject([{ userId: alice.id, tenantId: alice.tenantId, entityName }]);
    expect(errors[0]?.message).toContain(cause);
    expect(await left([file])).toEqual([COMPLETE]);
    expect(await statusOf(alice)).toBe(USER_STATUS.DeletionRequested);

    storageDown = false;
    expect(await run()).toMatchObject({ processedUserIds: [alice.id], errors: [] });
    expect(await left([file])).toEqual([GONE]);
    expect(await statusOf(alice)).toBe(USER_STATUS.Deleted);
  });
});

test("the registered job finds the store by itself", async () => {
  const file = await storedFile(await dueMember());
  await suite.runForgetJob();
  expect(await left([file])).toEqual([GONE]);
});

test("without a store the contract's file stays findable and the user is still forgotten", async () => {
  const alice = await dueMember();
  const file = await storedContract(alice);
  expect((await suite.runForget()).processedUserIds).toEqual([alice.id]);
  expect(await left([file])).toEqual([COMPLETE]);
});

test("a tenant that has to keep files keeps them without the person, others do not", async () => {
  const [keeping, plain] = [newTenantId(), newTenantId()];
  await anonymizeOnForget(keeping, "fileRef");
  const alice = await dueMember({ tenants: [keeping, plain] });
  const kept = await storedFile(alice, keeping);
  await storedFile(alice, plain);
  expect((await storedFiles()).map(({ owner }) => owner)).toEqual([alice.id, alice.id]);
  expect((await forget()).processedUserIds).toEqual([alice.id]);
  expect(await storedFiles()).toEqual([{ id: kept.id, owner: null, isDeleted: false }]);
});

describe("a server that gets no store of its own for uploads", () => {
  const production = dataRightsSuite({ fileStore: store });

  test("uploads into the store forgetting deletes from", async () => {
    const alice = await production.dueMember();
    const { storageKey } = await uploaded(production.stack, alice);
    expect(await store.exists(storageKey)).toBe(true);
    const buildStorageProvider = production.storageOf();
    const { processedUserIds } = await production.runForget({ buildStorageProvider });
    expect(processedUserIds).toEqual([alice.id]);
    expect(await store.exists(storageKey)).toBe(false);
  });
});
