// A claimed file keeps the storage key of its source tenant. The new tenant is charged for it, and
// its erasure jobs must still delete the bytes.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createImageField,
  createTextField,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  deriveKey,
  filesStorageTrackingFeature,
  tenantStorageUsageTable,
} from "@cosmicdrift/kumiko-framework/files";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { colleagueOf, runJob, writtenAt } from "@cosmicdrift/kumiko-testing/helpers";
import { createDataRetentionFeature } from "../../data-retention/feature.ts";
import { handoverStage } from "./handover-stage.ts";

const carEntity = createEntity({
  name: "car",
  table: "handover_car",
  transferable: true,
  fields: {
    name: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    photo: createImageField(),
  },
  retention: { keepFor: "30d", strategy: "hardDelete" },
});

const provider = createInMemoryFileProvider();
const activeTenants: TenantId[] = [];
const { stack, rowOf, change, homesOf, newHandover } = handoverStage(
  [carEntity],
  [
    defineFeature("handover-cars", (r) => r.entity(carEntity)),
    createFilesFeature(),
    filesStorageTrackingFeature,
    createDataRetentionFeature(),
  ],
  {
    files: { storageProvider: provider },
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => activeTenants },
  },
);

const daysAgo = <T>(days: number, write: () => Promise<T>): Promise<T> =>
  writtenAt(Temporal.Now.instant().subtract({ hours: days * 24 }), write);

/** A car with a photo, and the original and one derivative of it in the store. */
function carHandover() {
  const handover = newHandover();
  const { source, destination, claimant, seed, seedFile, claim } = handover;
  activeTenants.push(destination);
  return {
    ...handover,
    async carWithPhoto() {
      const car = await seed("car", { name: "my car" });
      const original = `${source}/car/${car.id}/photo/front.jpg`;
      const keys = [original, deriveKey(original, "thumb-0123456789abcdef")];
      for (const key of keys) await provider.write(key, new Uint8Array([1, 2, 3]), "image/jpeg");
      const photo = await seedFile(car, original);
      await change(car, { photo: photo.id }, source);
      return { car, photo, keys };
    },
    async claimCar(car: Parameters<typeof claim>[0]) {
      expect((await claim(car)).movedEntities).toEqual({ car: 1, fileRef: 1 });
    },
    async deletePhoto({ id }: { readonly id: string }) {
      const admin = colleagueOf(claimant, ["Admin"]);
      const headers = { Authorization: `Bearer ${await stack.jwt.sign(admin)}` };
      const deleted = await stack.http.raw("DELETE", `/api/files/${id}`, undefined, headers);
      expect(deleted.status).toBe(200);
    },
  };
}

test("the storage usage moves with the file, which the new tenant can delete", async () => {
  const { source, destination, carWithPhoto, claimCar, deletePhoto } = carHandover();
  const usageOf = async (tenantId: TenantId) => {
    await stack.eventDispatcher?.runOnce();
    const [row] = await selectMany(stack.db, tenantStorageUsageTable, { tenantId });
    return [Number(row?.["totalBytes"] ?? 0), Number(row?.["fileCount"] ?? 0)];
  };
  const { car, photo } = await carWithPhoto();
  expect(await usageOf(source)).toEqual([42, 1]);

  await claimCar(car);
  expect(await usageOf(source)).toEqual([0, 0]);
  expect(await usageOf(destination)).toEqual([42, 1]);
  expect(await homesOf(car, photo)).toEqual([destination]);

  await deletePhoto(photo);
  const projection = "files:projection:file-ref-entity";
  await rebuildProjection(projection, { db: stack.db, registry: stack.registry });
  expect(await rowOf(photo)).toMatchObject({ tenantId: destination, isDeleted: true });
  expect(await usageOf(destination)).toEqual([0, 0]);
});

describe("the bytes under the source tenant's key are deleted by", () => {
  test("the soft-delete cleanup of the new tenant", async () => {
    const { destination, carWithPhoto, claimCar, deletePhoto } = carHandover();
    const { car, photo, keys } = await daysAgo(410, carWithPhoto);
    await daysAgo(405, () => claimCar(car));
    expect(await homesOf(photo)).toEqual([destination]);
    await daysAgo(400, () => deletePhoto(photo));
    expect(provider.keys()).toEqual(expect.arrayContaining(keys));

    await runJob(stack, "soft-delete:job:cleanup");

    expect(provider.keys().filter((key) => keys.includes(key))).toEqual([]);
    expect(await rowOf(photo)).toBeUndefined();
    expect(await homesOf(car)).toEqual([destination]);
  });

  test("the retention of the new tenant, together with the car", async () => {
    const { carWithPhoto, claimCar } = carHandover();
    const { car, photo, keys } = await daysAgo(60, carWithPhoto);
    await claimCar(car);
    expect(provider.keys()).toEqual(expect.arrayContaining(keys));

    await runJob(stack, "data-retention:job:retention-cleanup");

    expect(provider.keys().filter((key) => keys.includes(key))).toEqual([]);
    expect(await rowOf(photo)).toBeUndefined();
    expect(await rowOf(car)).toBeUndefined();
  });
});
