import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFileRefFromBytes,
  createInMemoryFileProvider,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { probeWriteHandler, runJob, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { v5 as uuidv5 } from "uuid";
import * as z from "zod";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import {
  ConnectorHandlers,
  INBOUND_ITEM_CREATED_EVENT,
  INBOUND_ITEM_UPDATED_EVENT,
} from "../constants.ts";
import { ensureFolderChain } from "../folder-chain.ts";
import { moveInboundItem } from "../move-inbound-item.ts";
import { inboundItemExecutor, inboundItemTable } from "../schema/inbound-item.ts";
import { sha256Hex, uploadConnectorFile } from "../testing.ts";
import {
  answerOf,
  connectorsSuite,
  MAX_UPLOAD_BYTES,
  STORAGE_QUOTA_BYTES,
} from "./connectors-stack.ts";

// Same namespace as aggregate-id.ts; the old formula puts the path into the seed.
const INBOUND_ITEM_NAMESPACE = "c3b6d0a4-5f1e-4d7a-9a52-8e41b7c2f906";
const PROBE = "item-probe-test";

// Reads and seeds inbound items through a handler's own db, which tests cannot get from the stack.
const itemProbeFeature = defineFeature(PROBE, (r) => {
  const place = { connectorId: z.uuid(), relativePath: z.string() };
  // Stores an item the way versions before content identity did: one per path, own file and bytes.
  const legacyItem = z.object({ ...place, sha256: z.string(), bytes: z.array(z.number().int()) });
  r.writeHandler(
    probeWriteHandler("seed-legacy", legacyItem, async (ctx, item, user) => {
      const { connectorId, relativePath, sha256, bytes } = item;
      const fileRef = await createFileRefFromBytes(ctx, {
        fileName: "legacy.bin",
        mimeType: "application/octet-stream",
        data: Uint8Array.from(bytes),
        backup: false,
      });
      const folderNames = relativePath.split("/").slice(0, -1);
      const chain = await ensureFolderChain(connectorId, folderNames, user, ctx.db);
      if (!fileRef.isSuccess || !chain.isSuccess) throw new Error("legacy seed failed");
      const id = uuidv5(`${connectorId}:${sha256}:${relativePath}`, INBOUND_ITEM_NAMESPACE);
      const created = await inboundItemExecutor.create(
        {
          id,
          connectorId,
          folderId: chain.folderId,
          fileRefId: fileRef.data.id,
          relativePath,
          sha256,
          sizeBytes: bytes.length,
          sourceModifiedAt: ctx.tz.now(),
        },
        user,
        ctx.db,
      );
      if (!created.isSuccess) throw new Error("legacy seed failed");
      return { id };
    }),
  );
  // Moves an item the way the merge job does, bound to the version it read.
  const move = z.object({ ...place, id: z.uuid(), expectedVersion: z.number().int() });
  r.writeHandler(
    probeWriteHandler(
      "move",
      move,
      async (ctx, { expectedVersion, relativePath, ...item }, user) => {
        const target = { relativePath, sourceModifiedAt: ctx.tz.now() };
        const moved = await moveInboundItem(ctx.db, user, item, target, expectedVersion);
        if (!moved.isSuccess) throw new Error("move failed");
        return { stale: moved.stale, gone: moved.gone };
      },
    ),
  );
  r.writeHandler(
    probeWriteHandler("find", z.object({ id: z.uuid() }), async (ctx, { id }, user) => ({
      item: await inboundItemExecutor.detail({ id }, user, ctx.db),
    })),
  );
});

// Holds the next byte write while set, so that an upload can be overtaken by a later one.
let holdNextWrite: (() => Promise<void>) | undefined;
async function heldWrite(): Promise<void> {
  const hold = holdNextWrite;
  holdNextWrite = undefined;
  await hold?.();
}
const memory = createInMemoryFileProvider();
const fileProvider: InMemoryFileProvider = {
  ...memory,
  async write(...args) {
    await heldWrite();
    return memory.write(...args);
  },
  async writeStream(...args) {
    await heldWrite();
    return memory.writeStream(...args);
  },
};

const { stack, pair } = connectorsSuite({ features: [itemProbeFeature], fileProvider });
type Device = Awaited<ReturnType<typeof pair>>;

type ItemDetail = { relativePath: string; folderId: string | null; version: number };
/** The item with its decrypted path, or null when it is gone. */
async function itemOf({ admin }: Device, id: string): Promise<ItemDetail | null> {
  const command = `${PROBE}:write:find`;
  return (await stack.http.writeOk<{ item: ItemDetail | null }>(command, { id }, admin)).item;
}
const pathOf = async (device: Device, id: string) => (await itemOf(device, id))?.relativePath;
const eventTypesOf = async (id: string) =>
  (await storedEvents(stack.db, { aggregateId: id })).map(({ type }) => type);

// Not valid UTF-8: the route must hand the bytes through untouched.
const BINARY = Uint8Array.from([0xff, 0xfe, 0x80, 0x00, 0x41, 0xc3, 0x28]);
const text = (content: string) => new TextEncoder().encode(content);

describe("who may upload", () => {
  test("a request without a valid device token is 401 and creates nothing", async () => {
    const itemCount = async () => (await selectMany(stack.db, inboundItemTable, {})).length;
    const before = await itemCount();
    const file = { path: "a/none.bin", bytes: BINARY };
    const unknownToken = `ksat_${"x".repeat(40)}`;
    for (const token of [null, unknownToken, "not-a-device-token"]) {
      const refused = await uploadConnectorFile(stack, token, file);
      expect(await answerOf(refused)).toEqual({ status: 401, error: "invalid_token" });
    }
    const unknown = await uploadConnectorFile(stack, unknownToken, file);
    expect(unknown.headers.get("www-authenticate")).toBe("Bearer");
    // The satellite has this address built in.
    const byAddress = await stack.app.request("/connectors/v1/files", { method: "POST" });
    expect(byAddress.status).toBe(401);
    expect(await itemCount()).toBe(before);
  });

  test("revoking the connector stops the token at once", async () => {
    const device = await pair();
    await device.deliver("before/revoke.bin");
    const { connectorId, admin } = device;
    await stack.http.writeOk(ConnectorHandlers.revoke, { id: connectorId }, admin);
    expect((await device.upload("after/revoke.bin")).status).toBe(401);
    expect((await device.beat())["status"]).toBe(401);
    expect((await device.row())?.status).toBe("revoked");
  });
});

describe("a delivered file", () => {
  test("becomes an inbound item; the same file again is the same item", async () => {
    const device = await pair();
    const id = await device.deliver("invoices\\2026\\a.bin", BINARY);
    expect(await device.redeliver("invoices/2026/a.bin", BINARY)).toBe(id);
    expect(await device.storedItems()).toEqual([
      expect.objectContaining({
        id,
        connectorId: device.connectorId,
        sha256: sha256Hex(BINARY),
        sizeBytes: BINARY.byteLength,
        fileRefId: expect.stringMatching(/./),
      }),
    ]);
  });

  test("lives under the nobackup prefix of its tenant", async () => {
    const device = await pair();
    await device.deliver("Lieferscheine/LS-0001.bin");
    const keys = await device.storedKeys();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toStartWith(`nobackup/${device.admin.tenantId}/`);
  });

  test("deleted, frees its bytes; delivered again, it is a new item", async () => {
    const device = await pair();
    await device.deliver("kept.bin", 20);
    const first = await device.deliver("redo.bin", 30);
    await device.deleteFile(first);
    expect(await device.storedKeys()).toHaveLength(1);
    expect((await device.view({})).usedBytes).toBe(20);

    const revived = await device.deliver("redo.bin", 30);
    expect(revived).not.toBe(first);
    expect(await device.redeliver("redo.bin", 30)).toBe(revived);
    expect(await device.namesIn()).toEqual(["kept.bin", "redo.bin"]);
  });

  test("delivered in parallel yields one item", async () => {
    const device = await pair();
    const sent = await Promise.all([1, 2, 3, 4].map(() => device.upload("race/one.bin")));
    for (const { status } of sent) expect([200, 201]).toContain(status);
    const answers = await Promise.all(sent.map(answerOf));
    expect(new Set(answers.map(({ id }) => id)).size).toBe(1);
    expect(await device.storedItems()).toHaveLength(1);
  });

  test("repeated with a source time finer than a millisecond writes no update event", async () => {
    const device = await pair();
    const file = ["precise/p.bin", 10, { mtime: "2026-11-18T08:30:00.123456789Z" }] as const;
    const id = await device.deliver(...file);
    await device.redeliver(...file);
    expect(await eventTypesOf(id)).toEqual([INBOUND_ITEM_CREATED_EVENT]);
  });
});

describe("the same bytes under another path", () => {
  test("move the item there: no new bytes, no second created event", async () => {
    const device = await pair();
    const id = await device.deliver("invoices/2026/a.bin", BINARY);
    const before = await itemOf(device, id);
    expect(await device.redeliver("invoices/2027/copy.bin", BINARY)).toBe(id);
    expect(await device.storedItems()).toHaveLength(1);
    expect(await device.storedKeys()).toHaveLength(1);
    expect(await eventTypesOf(id)).toEqual([
      INBOUND_ITEM_CREATED_EVENT,
      INBOUND_ITEM_UPDATED_EVENT,
    ]);

    const year = await device.folder("2027", (await device.folder("invoices")).id);
    const moved = await itemOf(device, id);
    expect(moved).toMatchObject({ relativePath: "invoices/2027/copy.bin", folderId: year.id });
    expect(moved?.folderId).not.toBe(before?.folderId);
  });

  test("move an item from the device root into a new folder chain", async () => {
    const device = await pair();
    const id = await device.deliver("flat.bin", BINARY);
    await device.redeliver("New/Deep/flat.bin", BINARY);
    const { id: folderId } = await device.folder("Deep", (await device.folder("New")).id);
    expect(await itemOf(device, id)).toMatchObject({ relativePath: "New/Deep/flat.bin", folderId });
  });

  test("leave the old item alone when its version changed meanwhile", async () => {
    const device = await pair();
    const id = await device.deliver("race/r.bin");
    const version = (await itemOf(device, id))?.version ?? 0;
    const { connectorId, admin } = device;
    const move = (expectedVersion: number) => {
      const target = { id, connectorId, relativePath: "race/elsewhere.bin", expectedVersion };
      return stack.http.writeOk(`${PROBE}:write:move`, target, admin);
    };
    expect(await move(version - 1)).toEqual({ stale: true, gone: false });
    expect(await pathOf(device, id)).toBe("race/r.bin");
    expect(await move(version)).toEqual({ stale: false, gone: false });
    expect(await pathOf(device, id)).toBe("race/elsewhere.bin");
  });

  test("make the folder they leave empty disappear from the tree", async () => {
    const device = await pair();
    await device.deliver("Vacated/inner/v.bin", BINARY);
    expect(await device.namesIn()).toEqual(["Vacated"]);
    await device.redeliver("Occupied/v.bin", BINARY);
    expect(await device.namesIn()).toEqual(["Occupied"]);
  });

  test("are a new item while the old one sits in a folder being deleted", async () => {
    const device = await pair();
    const doomed = await device.deliver("Dying/x.bin", BINARY);
    await device.deleteFolder("Dying");
    expect(await device.deliver("Alive/x.bin", BINARY)).not.toBe(doomed);
    expect(await device.storedItems()).toHaveLength(2);
  });
});

describe("refused uploads store nothing", () => {
  type Upload = Parameters<Device["upload"]>;
  const refusals: [string, number, Upload][] = [
    ["a wrong hash", 400, ["x/bad.bin", 10, { sha256: sha256Hex(BINARY) }]],
    ["a path that climbs out", 400, ["../escape.bin"]],
    ["an absolute path", 400, ["/abs/file.bin"]],
    ["a drive letter", 400, ["C:\\drive.bin"]],
    ["a path that climbs out midway", 400, ["a/../../b.bin"]],
    ["a source time that is none", 400, ["x/time.bin", 10, { mtime: "yesterday" }]],
    ["a file above the size limit", 413, ["x/big.bin", MAX_UPLOAD_BYTES + 1]],
  ];
  test.each(refusals)("%s is %d", async (_name, status, file) => {
    const device = await pair();
    expect((await device.upload(...file)).status).toBe(status);
    expect(await device.storedItems()).toEqual([]);
  });

  const noPdf = text("plain text, no header");
  const rejections: [string, string, Upload][] = [
    ["a system file", "path_rejected", ["Rechnungen/Thumbs.db"]],
    ["the recycle bin", "path_rejected", ["$RECYCLE.BIN/x.pdf"]],
    ["a lock file", "path_rejected", ["Büro/~$Angebot.docx"]],
    ["a .pdf without a PDF header", "file_rejected", ["Propostas/text.pdf", noPdf]],
  ];
  test.each(rejections)("%s is 422 %s", async (_name, error, file) => {
    const device = await pair();
    expect(await answerOf(await device.upload(...file))).toEqual({ status: 422, error });
    expect(await device.storedItems()).toEqual([]);
  });

  test("a PDF with bytes before its header is accepted", async () => {
    const device = await pair();
    const scan = text("\r\n\r\n%PDF-1.4\n%EOF\n");
    expect((await device.upload("Propostas/scan.pdf", scan)).status).toBe(201);
  });
});

describe("connectors storage quota", () => {
  const STORAGE_FULL = { i18nKey: "connectors.sync.detail.storageFull" };

  test("an upload beyond the tenant quota stores nothing and answers 507", async () => {
    const device = await pair();
    const id = await device.deliver("a/one.bin", STORAGE_QUOTA_BYTES - 4);
    const over = await answerOf(await device.upload("a/two.bin", 5));
    expect(over).toEqual({ status: 507, error: "storage_quota_exceeded" });
    expect(await device.storedItems()).toHaveLength(1);
    expect(await device.storedKeys()).toHaveLength(1);
    expect(await device.redeliver("a/one.bin", STORAGE_QUOTA_BYTES - 4)).toBe(id);
  });

  test("an upload accepted late keeps the refusal of one that began after it", async () => {
    const device = await pair();
    await device.deliver("a/filler.bin", STORAGE_QUOTA_BYTES - 4);
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    holdNextWrite = () => {
      reached.resolve();
      return release.promise;
    };
    const slowlyAccepted = device.deliver("a/slow.bin", 3);
    await reached.promise;
    expect((await device.upload("a/refused.bin", 5)).status).toBe(507);
    expect((await device.row())?.syncDetail).toEqual(STORAGE_FULL);

    release.resolve();
    await slowlyAccepted;
    expect((await device.row())?.syncDetail).toEqual(STORAGE_FULL);
  });
});

describe("merge-duplicate-items", () => {
  async function pairWithTenantRow(key: string): Promise<Device> {
    const device = await pair("Main");
    // The job fans out over active tenants, so the tenant needs its row.
    const tenant = { id: device.admin.tenantId, key, name: "Tenant" };
    await stack.http.writeOk(TenantHandlers.create, tenant, TestUsers.systemAdmin);
    return device;
  }
  async function seedLegacy(device: Device, relativePath: string, content: string) {
    const { connectorId, admin } = device;
    const sha256 = sha256Hex(text(content));
    const item = { connectorId, relativePath, sha256, bytes: [...text(content + relativePath)] };
    const { id } = await stack.http.writeOk<{ id: string }>(
      `${PROBE}:write:seed-legacy`,
      item,
      admin,
    );
    stack.clock?.advance({ seconds: 5 });
    return id;
  }
  const runMerge = () => runJob(stack, "connectors:job:merge-duplicate-items");

  test("keeps the oldest item at the newest path, ignores doomed and foreign items", async () => {
    const main = await pairWithTenantRow("connectors-merge");
    const other = await pair("Other", main.admin);
    const oldest = await seedLegacy(main, "Old/a.bin", "ABCD");
    await seedLegacy(main, "Mid/a.bin", "ABCD");
    const newest = await seedLegacy(main, "Root/Moved/a.bin", "ABCD");
    const foreign = await seedLegacy(other, "Foreign/a.bin", "ABCD");
    // A copy in a folder being deleted is neither a candidate nor a path source.
    await seedLegacy(main, "Dying/b.bin", "QR");
    const livePartner = await seedLegacy(main, "Live/b.bin", "QR");
    await main.deleteFolder("Dying");
    expect(await main.storedItems()).toHaveLength(6);
    expect(await main.storedKeys()).toHaveLength(6);
    const { usedBytes } = await main.view({});

    await runMerge();
    const expectMerged = async () => {
      const left = (await main.storedItems()).map(({ id }) => id);
      expect(left.sort()).toEqual([oldest, foreign, livePartner].sort());
      expect(await main.storedKeys()).toHaveLength(3);
    };
    await expectMerged();
    expect(await pathOf(main, oldest)).toBe("Root/Moved/a.bin");
    expect(await pathOf(main, foreign)).toBe("Foreign/a.bin");
    expect(await pathOf(main, livePartner)).toBe("Live/b.bin");
    expect(await itemOf(main, newest)).toBeNull();
    expect((await main.view({})).usedBytes).toBeLessThan(usedBytes);

    await runMerge();
    await expectMerged();
  });

  test("a delivery that moved an item before the job ran keeps its path", async () => {
    const device = await pairWithTenantRow("connectors-merge-moved");
    const first = await seedLegacy(device, "L1/c.bin", "abc");
    const second = await seedLegacy(device, "L2/c.bin", "abc");
    expect(await device.redeliver("P3/c.bin", text("abc"))).toBe(first);
    await runMerge();
    expect(await pathOf(device, first)).toBe("P3/c.bin");
    expect(await itemOf(device, second)).toBeNull();
  });
});
