// An entityList with `trash` boots on a softDelete entity and the requests the
// trash view makes (list with onlyDeleted, restore verb) bring a deleted row back.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { defineEntityQueryHandler, defineEntityWriteHandler } from "../engine/entity-handlers.ts";
import { createEntity, createTextField, defineFeature } from "../engine/index.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { TestUsers, testTenantId } from "../seeding/seed-users.ts";

const gadgetEntity = createEntity({
  name: "gadget",
  table: "trash_screen_gadgets",
  softDelete: true,
  fields: { title: createTextField({ personal: false, reason: "test_fixture", required: true }) },
  access: { read: { Admin: "all" }, write: { Admin: "all" } },
});

const trashScreenFeature = defineFeature("trashscreen", (r) => {
  r.entity(gadgetEntity);
  for (const verb of ["create", "delete", "restore"] as const) {
    r.writeHandler(
      defineEntityWriteHandler(`gadget:${verb}`, gadgetEntity, { access: { roles: ["Admin"] } }),
    );
  }
  r.queryHandler(
    defineEntityQueryHandler("gadget:list", gadgetEntity, { access: { roles: ["Admin"] } }),
  );
  r.screen({
    id: "gadget-list",
    type: "entityList",
    entity: "gadget",
    columns: ["title"],
    trash: {},
  });
});

const admin: SessionUser = { ...TestUsers.admin, tenantId: testTenantId(1) };

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({ features: [trashScreenFeature] });
  await unsafeCreateEntityTable(stack.db, gadgetEntity, "gadget");
});

afterAll(async () => {
  await stack.cleanup();
});

type ListResult = { rows: Array<Record<string, unknown>>; retentionDays?: number };
const titles = (result: ListResult): unknown[] => result.rows.map((row) => row["title"]);

describe("entityList trash", () => {
  test("the trash view lists the deleted row and restore brings it back", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "trashscreen:write:gadget:create",
      { title: "Widget" },
      admin,
    );
    await stack.http.writeOk("trashscreen:write:gadget:delete", { id: created.id }, admin);

    const live = await stack.http.queryOk<ListResult>("trashscreen:query:gadget:list", {}, admin);
    expect(titles(live)).not.toContain("Widget");
    expect(live.retentionDays).toBeUndefined();
    const trash = await stack.http.queryOk<ListResult>(
      "trashscreen:query:gadget:list",
      { onlyDeleted: true },
      admin,
    );
    expect(titles(trash)).toContain("Widget");
    // No config feature in this stack: the default period of the cleanup job.
    expect(trash.retentionDays).toBe(30);

    await stack.http.writeOk("trashscreen:write:gadget:restore", { id: created.id }, admin);

    const restored = await stack.http.queryOk<ListResult>(
      "trashscreen:query:gadget:list",
      {},
      admin,
    );
    expect(titles(restored)).toContain("Widget");
    const emptied = await stack.http.queryOk<ListResult>(
      "trashscreen:query:gadget:list",
      { onlyDeleted: true },
      admin,
    );
    expect(titles(emptied)).not.toContain("Widget");
  });
});
