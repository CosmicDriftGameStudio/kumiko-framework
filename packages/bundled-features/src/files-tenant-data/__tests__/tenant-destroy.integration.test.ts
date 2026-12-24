// What a destroyed tenant takes with it from the file storage, also after a tenant handover: the
// row then belongs to the new tenant while its bytes stay under the one that uploaded them.

import { describe, expect, test } from "bun:test";
import { isPiiCiphertext, PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { createTenantDataDestroyDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  createInMemoryFileProvider,
  fileRefsTable,
  tenantExportPrefix,
} from "@cosmicdrift/kumiko-framework/files";
import { updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { decryptStoredPii } from "../../shared/index.ts";
import { fileRefStorageDestroyHook, fileRefTenantDestroyHook } from "../hooks.ts";
import { derivativeOf, filesTenantDataSuite, keyOf } from "./files-tenant-data-stage.ts";

const suite = filesTenantDataSuite();
const { stack, storage, inStorage, createTenant, seedFileRef, fileRefsOf } = suite;
const { store, storedKeys, destroyWithFiles } = suite;

describe("destroying a tenant", () => {
  test("purges its rows and every key under its prefixes, other tenants keep theirs", async () => {
    const doomed = await createTenant("doomed");
    const survivor = await createTenant("survivor");
    const original = keyOf(doomed);
    // Decrypted GDPR exports live under exports/{tenantId}/, outside the tenant's own prefix.
    const exportPrefix = tenantExportPrefix(doomed);
    const fileRefId = await seedFileRef(doomed, original);
    await store(original, derivativeOf(original), `${doomed}/some-other-file.bin`);
    await store(`${exportPrefix}job-1.zip`);
    await seedFileRef(survivor, keyOf(survivor));
    await store(keyOf(survivor));

    await destroyWithFiles(doomed, inStorage);
    // No isDeleted filter: a row in the trash would still show up.
    expect(await fileRefsOf(doomed)).toEqual([]);
    expect(await storedKeys(`${doomed}/`, exportPrefix)).toEqual([]);
    expect(await fileRefsOf(survivor)).toHaveLength(1);
    expect(await storedKeys(`${survivor}/`)).toEqual([keyOf(survivor)]);

    // The event proves the purge went through the executor and survives a rebuild.
    expect(await suite.eventTypesOf(fileRefId)).toContain("fileRef.forgotten");
    const [created] = await suite.eventsOf(fileRefId);
    const storedName = created?.payload["fileName"];
    expect(isPiiCiphertext(storedName)).toBe(true);
    expect(await decryptStoredPii(String(storedName), "fileName", "test")).toBe(
      PII_ERASED_SENTINEL,
    );
  });

  test("without a wired storage the rows still go and the binary stays", async () => {
    const doomed = await createTenant("doomed");
    await seedFileRef(doomed, keyOf(doomed));
    await store(keyOf(doomed));

    await destroyWithFiles(doomed);
    expect(await fileRefsOf(doomed)).toEqual([]);
    expect(await storage.exists(keyOf(doomed))).toBe(true);
  });
});

describe("after a tenant handover", () => {
  async function handedOverFile(from: TenantId, to: TenantId, upload?: string): Promise<string> {
    const key = keyOf(from, upload);
    const id = await seedFileRef(from, key);
    await updateRows(
      stack.db,
      fileRefsTable,
      { tenantId: to },
      { id },
      { projectionOnly: "stands in for the tenant-handover move, which writes the row directly" },
    );
    return key;
  }

  test("the new tenant's destruction deletes the binary outside its own prefix", async () => {
    const source = await createTenant("source");
    const destination = await createTenant("destination");
    const key = await handedOverFile(source, destination);
    await store(key);

    await destroyWithFiles(destination, inStorage);
    expect(await fileRefsOf(destination)).toEqual([]);
    expect(await storage.exists(key)).toBe(false);
  });

  test("with a storage per tenant the binary goes from the one of the old tenant", async () => {
    const source = await createTenant("source");
    const destination = await createTenant("destination");
    const key = await handedOverFile(source, destination);
    const storageOfSource = createInMemoryFileProvider();
    const storageOfDestination = createInMemoryFileProvider();
    await storageOfSource.write(key, new Uint8Array([1]));

    await destroyWithFiles(destination, async (tenantId) =>
      tenantId === source ? storageOfSource : storageOfDestination,
    );
    expect(await storageOfSource.exists(key)).toBe(false);
  });

  test("the old tenant's destruction keeps claimed files and their derivatives only", async () => {
    const source = await createTenant("source");
    const destination = await createTenant("destination");
    const first = await handedOverFile(source, destination, "u1");
    const second = await handedOverFile(source, destination, "u2");
    const claimed = [first, second].flatMap((key) => [key, derivativeOf(key, "medium")]);
    // Shares the original's leading characters but not its stem.
    const sibling = first.replace(/\.jpg$/, "-sibling.jpg");
    await store(...claimed, sibling, `${source}/some-other-file.bin`);

    await destroyWithFiles(source, inStorage);
    expect(await fileRefsOf(destination)).toHaveLength(2);
    expect(await storedKeys(`${source}/`)).toEqual(claimed.sort());
  });
});

describe("destroy hooks and their deadline", () => {
  const inOneDay = () => Date.now() + 24 * 60 * 60 * 1000;
  const purgeRows = (tenantId: TenantId, deadlineAt: number) =>
    fileRefTenantDestroyHook({
      db: createTenantDataDestroyDb({ db: stack.db, tenantId }),
      registry: stack.registry,
      tenantId,
      deadlineAt,
      fileProviderResolver: inStorage,
    });
  const wipeStorage = (tenantId: TenantId, deadlineAt: number, fileProviderResolver = inStorage) =>
    fileRefStorageDestroyHook(tenantId, {
      tenantId,
      db: stack.db,
      deadlineAt,
      fileProviderResolver,
    });

  // The storage hook reads the clock only after list(), so an expired deadline is also what a
  // list() that used up the whole budget leaves behind.
  const rows = {
    destroyHook: purgeRows,
    seed: seedFileRef,
    left: async (id: TenantId) => (await fileRefsOf(id)).length,
  };
  const binaries = {
    destroyHook: wipeStorage,
    seed: (_id: TenantId, key: string) => store(key),
    left: async (id: TenantId) => (await storedKeys(`${id}/`)).length,
  };
  test.each([
    ["rows", rows],
    ["binaries", binaries],
  ])("%s: an expired deadline still clears one chunk, the next run ends", async (_what, target) => {
    const { destroyHook, seed, left } = target;
    const tenantId = await createTenant("doomed");
    for (const file of ["a.bin", "b.bin"]) await seed(tenantId, `${tenantId}/${file}`);

    expect(await destroyHook(tenantId, Date.now() - 1)).toEqual({ done: false, processed: 2 });
    expect(await left(tenantId)).toBe(0);
    expect(await destroyHook(tenantId, inOneDay())).toEqual({ done: true, processed: 0 });
    expect(await left(tenantId)).toBe(0);
  });

  test("binaries: a failing delete of the last key fails the run", async () => {
    const tenantId = await createTenant("doomed");
    await store(`${tenantId}/only.bin`);
    const failing = {
      ...storage,
      delete: async () => {
        throw new Error("storage delete failed");
      },
    };

    await expect(wipeStorage(tenantId, inOneDay(), async () => failing)).rejects.toThrow(
      "storage delete failed",
    );
    expect(await storedKeys(`${tenantId}/`)).toHaveLength(1);
  });
});
