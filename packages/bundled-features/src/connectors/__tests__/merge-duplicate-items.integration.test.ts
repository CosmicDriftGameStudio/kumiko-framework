import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { ConnectorHandlers, ConnectorQueries } from "../constants.ts";
import { inboundItemTable } from "../schema/inbound-item.ts";
import { sha256Hex, uploadConnectorFile } from "../testing.ts";
import {
  pairDevice,
  setupConnectorsStack,
  teardownConnectorsStack,
  tenantAdmin,
} from "./connectors-stack.ts";
import { ItemProbe, itemProbeFeature } from "./item-probe-feature.ts";

// Two merged duplicates plus the doomed copy the folder sweep removes while the jobs drain.
const SWEPT_AND_MERGED = 3;
const MERGE_JOB = "connectors:job:merge-duplicate-items";

const provider = createInMemoryFileProvider();
let stack: TestStack;
let connectorId: string;
let token: string;
let otherConnectorId: string;

type ItemRow = { id: string; sizeBytes: number };

const items = () => selectMany<ItemRow>(stack.db, inboundItemTable, {});
const probe = (id: string) =>
  stack.http.queryOk<{ relativePath: string } | null>(ItemProbe.pathOf, { id }, tenantAdmin);

async function runMerge(): Promise<void> {
  await stack.jobRunner?.dispatch(MERGE_JOB, {});
  await stack.drainJobs();
}

// One item per path for the same content, each with its own file and bytes, as older versions stored them.
async function seedLegacy(connector: string, path: string, content: Uint8Array): Promise<string> {
  const seeded = await stack.http.writeOk<{ id: string }>(
    ItemProbe.seedLegacy,
    {
      connectorId: connector,
      relativePath: path,
      sha256: sha256Hex(content),
      bytes: [...content, ...new TextEncoder().encode(path)],
    },
    tenantAdmin,
  );
  stack.clock?.advance({ seconds: 5 });
  return seeded.id;
}

beforeAll(async () => {
  stack = await setupConnectorsStack({ extraFeatures: [itemProbeFeature] }, undefined, provider);
  // The job fans out over active tenants, so the tenant needs its row.
  await stack.http.writeOk(
    TenantHandlers.create,
    { id: tenantAdmin.tenantId, key: "connectors-merge", name: "Tenant" },
    TestUsers.systemAdmin,
  );
  ({ connectorId, token } = await pairDevice(stack, "Main"));
  ({ connectorId: otherConnectorId } = await pairDevice(stack, "Other"));
});
afterAll(() => teardownConnectorsStack(stack));

describe("merge-duplicate-items", () => {
  test("keeps the oldest item at the newest path, deletes the others with their bytes, and ignores doomed and foreign items", async () => {
    const shared = Uint8Array.from([0x41, 0x42, 0x43, 0x44]);
    const oldest = await seedLegacy(connectorId, "Old/a.bin", shared);
    const middle = await seedLegacy(connectorId, "Mid/a.bin", shared);
    const newest = await seedLegacy(connectorId, "Root/Moved/a.bin", shared);
    const foreign = await seedLegacy(otherConnectorId, "Foreign/a.bin", shared);
    // A copy in a folder being deleted is neither a candidate nor a path source: its live partner stays as it is.
    const other = Uint8Array.from([0x51, 0x52]);
    await seedLegacy(connectorId, "Dying/b.bin", other);
    const livePartner = await seedLegacy(connectorId, "Live/b.bin", other);
    const folders = await stack.http.queryOk<{ rows: { id: string; name: string }[] }>(
      ConnectorQueries.inboundFolder,
      { connectorId },
      tenantAdmin,
    );
    await stack.http.writeOk(
      ConnectorHandlers.deleteFolder,
      { id: folders.rows.find((row) => row.name === "Dying")?.id },
      tenantAdmin,
    );

    const bytesBefore = (await provider.list("")).length;
    const usedBefore = (await items()).reduce((sum, row) => sum + row.sizeBytes, 0);
    expect(await items()).toHaveLength(6);

    await runMerge();

    const left = await items();
    expect(left.map((row) => row.id).sort()).toEqual([oldest, foreign, livePartner].sort());
    expect(left).not.toContainEqual(expect.objectContaining({ id: middle }));
    expect((await probe(oldest))?.relativePath).toBe("Root/Moved/a.bin");
    expect((await probe(foreign))?.relativePath).toBe("Foreign/a.bin");
    expect((await probe(livePartner))?.relativePath).toBe("Live/b.bin");
    expect(await probe(newest)).toBeNull();
    expect((await provider.list("")).length).toBe(bytesBefore - SWEPT_AND_MERGED);
    expect(left.reduce((sum, row) => sum + row.sizeBytes, 0)).toBeLessThan(usedBefore);

    const snapshot = left.map((row) => row.id).sort();
    await runMerge();
    expect((await items()).map((row) => row.id).sort()).toEqual(snapshot);
    expect((await provider.list("")).length).toBe(bytesBefore - SWEPT_AND_MERGED);
  });

  test("a delivery that moved an item before the job ran keeps its path", async () => {
    const content = Uint8Array.from([0x61, 0x62, 0x63]);
    const first = await seedLegacy(connectorId, "L1/c.bin", content);
    const second = await seedLegacy(connectorId, "L2/c.bin", content);
    const moved = await uploadConnectorFile(stack, token, { path: "P3/c.bin", bytes: content });
    expect(moved.status).toBe(200);
    expect(((await moved.json()) as { id: string }).id).toBe(first);

    await runMerge();

    expect((await probe(first))?.relativePath).toBe("P3/c.bin");
    expect(await probe(second)).toBeNull();
  });
});
