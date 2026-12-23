import { describe, expect, test } from "bun:test";
import { runConnectorJobs } from "../testing.ts";
import { connectorsSuite } from "./connectors-stack.ts";

const { stack, pair } = connectorsSuite();

describe("deleting a folder", () => {
  test("one call removes 25 files in several batches, their bytes and every folder", async () => {
    const device = await pair();
    for (let n = 0; n < 25; n += 1) {
      await device.deliver(`${["Big/a", "Big/a/b", "Big"][n % 3]}/f${n}.bin`, 12);
    }
    await device.deliver("Other/keep.bin", 12);
    await device.deliver("keep.bin", 12);
    expect(await device.storedKeys()).toHaveLength(27);

    await device.deleteFolder("Big");
    // Marked at once and named apart, but the bytes count until the sweep removed them.
    expect((await device.folder("Big")).deleting).toBe(true);
    expect(await device.view({})).toMatchObject({ usedBytes: 27 * 12, deletingBytes: 25 * 12 });
    await runConnectorJobs(stack);

    expect(await device.storedFolders()).toHaveLength(1);
    expect(await device.storedItems()).toHaveLength(2);
    expect(await device.storedKeys()).toHaveLength(2);
    expect(await device.view({})).toMatchObject({ usedBytes: 2 * 12, deletingBytes: 0 });
    expect(await device.namesIn()).toEqual(["Other", "keep.bin"]);
  });

  const DELIVERED = "Folder/old.bin";
  const NEXT_DELIVERIES = [
    ["another file", "new.bin"],
    ["the same file unchanged", "old.bin"],
  ] as const;

  test.each(NEXT_DELIVERIES)(
    "%s sent before the sweep lands in a fresh folder",
    async (_, file) => {
      const device = await pair();
      await device.deliver(DELIVERED);
      const doomedId = await device.deleteFolder("Folder");
      await device.deliver(`Folder/${file}`);
      await runConnectorJobs(stack);
      const fresh = await device.folder("Folder");
      expect(fresh.id).not.toBe(doomedId);
      expect(fresh.deleting).toBe(false);
      expect(await device.namesIn("Folder")).toEqual([file]);
    },
  );

  test.each(NEXT_DELIVERIES)("%s sent after the sweep recreates the folder", async (_, file) => {
    const device = await pair();
    await device.deliver(DELIVERED);
    await device.deleteFolder("Folder");
    await runConnectorJobs(stack);
    await device.deliver(`Folder/${file}`);
    expect((await device.folder("Folder")).deleting).toBe(false);
    expect(await device.namesIn("Folder")).toEqual([file]);
  });

  test("two folders at once: all their files stop counting and a redelivery is kept", async () => {
    const device = await pair();
    await device.deliver("TwinA/sub/x.bin");
    await device.deliver("TwinA/y.bin");
    await device.deliver("TwinB/z.bin");
    expect((await device.view({})).deletingBytes).toBe(0);
    await device.deleteFolder("TwinA");
    await device.deleteFolder("TwinB");
    expect((await device.view({})).deletingBytes).toBe(30);

    await device.deliver("TwinA/sub/x.bin");
    await device.deliver("TwinB/z.bin");
    await runConnectorJobs(stack);
    const { rows } = await device.view();
    expect(rows.map(({ name, deleting }) => [name, deleting])).toEqual([
      ["TwinA", false],
      ["TwinB", false],
    ]);
  });

  test("deleted bytes still count against the quota until the sweep removed them", async () => {
    const device = await pair();
    await device.deliver("Full/a.bin", 300);
    await device.deleteFolder("Full");
    expect((await device.upload("Other/b.bin", 300)).status).toBe(507);
    await runConnectorJobs(stack);
    await device.deliver("Other/b.bin", 300);
  });
});
