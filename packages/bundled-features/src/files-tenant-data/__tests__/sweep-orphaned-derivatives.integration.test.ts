// The manual job that removes derivatives whose original is gone, left behind by deletions that ran
// before binaries were cleaned up with their rows. It runs through its registration.

import { describe, expect, test } from "bun:test";
import { fileRefEntity, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { deleteRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import {
  derivativeOf,
  filesTenantDataSuite,
  keyOf,
  type ProviderResolver,
  SWEEP_JOB,
} from "./files-tenant-data-stage.ts";

const suite = filesTenantDataSuite();
const { stack, storage, createTenant, seedFileRef, store, storedKeys, sweepOrphans } = suite;

test("the job is started by hand only", () => {
  expect(stack.registry.getJob(SWEEP_JOB)?.trigger).toEqual({ manual: true });
});

describe("what the sweep deletes", () => {
  type Seed = (tenantId: string, original: string) => Promise<unknown>;
  const inTrash: Seed = async (tenantId, original) => {
    const id = await seedFileRef(tenantId, original);
    const target = { table: fileRefsTable, entity: fileRefEntity, entityName: "fileRef" };
    await deleteRowViaEventStore(stack.db, target, { id }, { tenantId });
    expect(await suite.fileRefsOf(tenantId)).toMatchObject([{ id, isDeleted: true }]);
  };

  test.each<[string, Seed]>([
    [
      "has a row and a binary",
      async (tenantId, original) => {
        await seedFileRef(tenantId, original);
        await store(original);
      },
    ],
    ["is in storage without a row", (_tenantId, original) => store(original)],
    ["has a row in the trash", inTrash],
  ])("a derivative stays when its original %s, an orphan goes", async (_case, seedOriginal) => {
    const tenantId = await createTenant("acme");
    const original = keyOf(tenantId);
    await seedOriginal(tenantId, original);
    await store(derivativeOf(original));
    const kept = await storedKeys(`${tenantId}/`);
    await store(derivativeOf(keyOf(tenantId, "orphaned")));

    const log = await sweepOrphans();
    expect(log).toEqual([expect.stringContaining("[files-tenant-data:sweep] complete")]);
    expect(await storedKeys(`${tenantId}/`)).toEqual(kept);
  });

  test("a dry run counts the orphan and deletes nothing", async () => {
    const orphan = derivativeOf(keyOf(await createTenant("acme")));
    await store(orphan);

    expect(await sweepOrphans({ dryRun: true })).toEqual([
      expect.stringContaining("wouldDelete=1"),
    ]);
    expect(await storage.exists(orphan)).toBe(true);
  });

  test("each tenant loses its own orphans only", async () => {
    const orphan = derivativeOf(keyOf(await createTenant("first")));
    const second = await createTenant("second");
    const owned = [derivativeOf(keyOf(second)), keyOf(second)].sort();
    await seedFileRef(second, keyOf(second));
    await store(orphan, ...owned);

    await sweepOrphans();
    expect(await storage.exists(orphan)).toBe(false);
    expect(await storedKeys(`${second}/`)).toEqual(owned);
  });
});

describe("a storage that does not answer", () => {
  test("without a wired storage the run is skipped", async () => {
    const orphan = derivativeOf(keyOf(await createTenant("acme")));
    await store(orphan);

    expect(await sweepOrphans({}, "no storage")).toEqual([]);
    expect(await storage.exists(orphan)).toBe(true);
  });

  const noStorage: ProviderResolver = async () => {
    throw new Error("no provider config");
  };
  const failingList: ProviderResolver = async () => ({
    ...storage,
    list: async () => {
      throw new Error("list boom");
    },
  });

  test.each([
    ["cannot be resolved", noStorage],
    ["cannot be listed", failingList],
  ])("a tenant whose storage %s is left out, the others are swept", async (_case, resolver) => {
    const broken = await createTenant("broken");
    const orphanOfBroken = derivativeOf(keyOf(broken));
    const orphanOfHealthy = derivativeOf(keyOf(await createTenant("healthy")));
    await store(orphanOfBroken, orphanOfHealthy);

    await sweepOrphans({}, async (id) => (id === broken ? resolver(id) : storage));
    expect(await storage.exists(orphanOfBroken)).toBe(true);
    expect(await storage.exists(orphanOfHealthy)).toBe(false);
  });
});
