import { describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { probeWriteHandler } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { INBOUND_ITEM_CREATED_EVENT } from "../constants.ts";
import { type ReadInboundFileContext, readInboundFile } from "../read-inbound-file.ts";
import { runConnectorJobs } from "../testing.ts";
import { connectorsSuite } from "./connectors-stack.ts";

const MAX_BYTES = 16;
const textBytes = (text: string) => new TextEncoder().encode(text);

async function read(ctx: ReadInboundFileContext, itemId: string) {
  const file = await readInboundFile(ctx, itemId, { maxBytes: MAX_BYTES });
  if (!file.isSuccess) return { failure: file.failure };
  const { relativePath, connectorName, bytes } = file.data;
  return { relativePath, connectorName, content: new TextDecoder().decode(bytes) };
}

const readByJob = new Map<string, Record<"delivered" | "unknown", unknown>>();

const readerFeature = defineFeature("inbound-reaction-fixture", (r) => {
  r.writeHandler(
    probeWriteHandler("read", z.object({ id: z.uuid() }), (ctx, { id }) => read(ctx, id)),
  );
  r.job({
    name: "read-delivered-file",
    trigger: { on: INBOUND_ITEM_CREATED_EVENT },
    runIn: "worker",
    handler: async (_payload, ctx) => {
      const itemId = ctx.triggerEvent?.aggregateId;
      if (itemId === undefined) return;
      const delivered = await read(ctx, itemId);
      readByJob.set(itemId, { delivered, unknown: await read(ctx, generateId()) });
    },
  });
});

const { stack, pair } = connectorsSuite({ features: [readerFeature] });
const readAs = (user: Awaited<ReturnType<typeof pair>>["admin"], id: string) =>
  stack.http.writeOk("inbound-reaction-fixture:write:read", { id }, user);

const NOT_FOUND = { failure: "not-found" };

describe("a job reacting to a delivered file", () => {
  test("fires on the created event and reads path, connector name and content", async () => {
    const device = await pair("Lantek PC");
    const id = await device.deliver("lantek/2026/parts.csv", textBytes("Q-1;Part A\n"));
    await runConnectorJobs(stack);
    expect(readByJob.get(id)).toEqual({
      delivered: {
        relativePath: "lantek/2026/parts.csv",
        connectorName: "Lantek PC",
        content: "Q-1;Part A\n",
      },
      unknown: NOT_FOUND,
    });
  });

  test("a file above maxBytes is reported as too-large without its content", async () => {
    const id = await (await pair()).deliver("lantek/big.csv", MAX_BYTES + 1);
    await runConnectorJobs(stack);
    expect(readByJob.get(id)?.delivered).toEqual({ failure: "too-large" });
  });
});

describe("readInboundFile from a write handler", () => {
  test("a user reads the file of the own tenant, another tenant's user finds nothing", async () => {
    const device = await pair("Lantek PC");
    const other = await pair("Other tenant PC");
    const id = await device.deliver("lantek/h.csv", textBytes("H;1"));
    expect(await readAs(device.admin, id)).toEqual({
      relativePath: "lantek/h.csv",
      connectorName: "Lantek PC",
      content: "H;1",
    });
    expect(await readAs(other.admin, id)).toEqual(NOT_FOUND);
  });

  test("a deleted item is not-found", async () => {
    const device = await pair();
    const id = await device.deliver("lantek/gone.csv");
    await device.deleteFile(id);
    expect(await readAs(device.admin, id)).toEqual(NOT_FOUND);
  });
});
