import { expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { runTenantDestructionSweep, seedDestroyingTenant } from "../../tenant-lifecycle/testing.ts";
import { deviceTable } from "../schema/device.ts";
import { deviceAuthorizationTable } from "../schema/device-authorization.ts";
import { connectorsSuite } from "./connectors-stack.ts";

const { stack, fileProvider, pair } = connectorsSuite();

async function driveDestruction(tenantId: string): Promise<string> {
  const now = getTemporal()
    .Now.instant()
    .add({ hours: 24 * 3650 });
  let status = "";
  for (let sweep = 0; sweep < 20 && !/^destroy(ed|Failed|Held)$/.test(status); sweep += 1) {
    await runTenantDestructionSweep({
      db: stack.db,
      registry: stack.registry,
      now,
      fileProviderResolver: async () => fileProvider,
    });
    const [row] = await selectMany(stack.db, tenantTable, { id: tenantId });
    status = String(row?.["status"]);
  }
  return status;
}

test("a destroyed tenant loses devices, pairings, files and bytes, its token dies", async () => {
  const device = await pair();
  const bystander = await pair();
  const { tenantId } = device.admin;
  const tenant = { id: tenantId, key: "connectors-destroy", name: "Tenant" };
  await stack.http.writeOk(TenantHandlers.create, tenant, TestUsers.systemAdmin);
  const profile = { profileKey: "eu-dsgvo" };
  await stack.http.writeOk("compliance-profiles:write:set-profile", profile, device.admin);

  const stored = async ({ admin, ...rows }: typeof device) => ({
    devices: (await selectMany(stack.db, deviceTable, { ownerTenantId: admin.tenantId })).length,
    items: (await rows.storedItems()).length,
    folders: (await rows.storedFolders()).length,
    files: (await rows.storedKeys()).length,
  });
  const oneOfEach = { devices: 1, items: 1, folders: 1, files: 1 };
  await device.deliver("a/b.bin");
  await bystander.deliver("a/b.bin");
  expect(await stored(device)).toEqual(oneOfEach);
  expect((await device.storedKeys())[0]).toStartWith(`nobackup/${tenantId}/`);

  await seedDestroyingTenant(stack, tenantId);
  expect(await driveDestruction(tenantId)).toBe("destroyed");

  expect(await stored(device)).toEqual({ devices: 0, items: 0, folders: 0, files: 0 });
  const pairings = { ownerTenantId: tenantId };
  expect(await selectMany(stack.db, deviceAuthorizationTable, pairings)).toEqual([]);
  expect((await device.upload("a/c.bin")).status).toBe(401);
  expect(await stored(bystander)).toEqual(oneOfEach);
});
