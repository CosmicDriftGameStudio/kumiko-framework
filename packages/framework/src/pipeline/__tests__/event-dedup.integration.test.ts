import { beforeEach, describe, expect, test } from "bun:test";
import {
  setupTestStackForSuite,
  sharedItemEntity,
  sharedItemTable,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { defineFeature, type SaveContext } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { createEventDedup } from "../event-dedup.ts";

const items = createEventStoreExecutor(sharedItemTable, sharedItemEntity, { entityName: "item" });
const saved: SaveContext[] = [];
const access = { roles: ["Admin"] };

const dedupFeature = defineFeature("dedup", (r) => {
  r.entity(sharedItemEntity);
  r.writeHandler({
    name: "item:create",
    schema: z.object({ name: z.string() }),
    handler: (event, ctx) => items.create(event.payload, event.user, ctx.db),
    access,
  });
  r.writeHandler({
    name: "item:update",
    schema: z.object({
      id: z.uuid(),
      version: z.number(),
      changes: z.record(z.string(), z.unknown()),
    }),
    handler: (event, ctx) => items.update(event.payload, event.user, ctx.db),
    access,
  });
  for (const target of ["item:create", "item:update"]) {
    r.hook({ type: "postSave", target, handler: async (result) => void saved.push(result) });
  }
});

const stack = setupTestStackForSuite(() => ({ features: [dedupFeature], systemHooks: [] }));
beforeEach(() => {
  saved.length = 0;
});

const create = (name: string) =>
  stack.http.writeOk("dedup:write:item:create", { name }, TestUsers.admin);

describe("postSave hooks fire for every write", () => {
  test("once per created entity", async () => {
    await create("First");
    expect(saved.map(({ data }) => data["name"])).toEqual(["First"]);
    await create("Second");
    expect(saved.map(({ data }) => data["name"])).toEqual(["First", "Second"]);
  });

  test("once per version of the same entity", async () => {
    const { id } = await create("Versioned");
    for (const version of [1, 2]) {
      const change = { id, version, changes: { name: `V${version + 1}` } };
      await stack.http.writeOk("dedup:write:item:update", change, TestUsers.admin);
    }
    expect(saved.map(({ data }) => data["version"])).toEqual([1, 2, 3]);
  });
});

test("tryAcquire lets each event id through once; versions are independent", async () => {
  const dedup = createEventDedup(stack.redis.redis, { ttlSeconds: 10 });
  expect(await dedup.tryAcquire("handler:5:1:postSave")).toBe(true);
  expect(await dedup.tryAcquire("handler:5:2:postSave")).toBe(true);
  expect(await dedup.tryAcquire("handler:5:1:postSave")).toBe(false);
});
