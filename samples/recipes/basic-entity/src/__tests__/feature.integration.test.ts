// Basic CRUD Sample — Integration Test
// Proves: create, read, update, delete, soft delete, optimistic locking, sort

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { SaveContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { taskFeature } from "../feature";

let stack: TestStack;

const admin = TestUsers.admin;
const user = createTestUser({ id: 2, roles: ["User"] });

beforeAll(async () => {
  stack = await setupTestStack({ features: [taskFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  stack.events.reset();
});

function createTask(payload: { title: string } & Record<string, unknown>, by: SessionUser = admin) {
  return stack.http.writeOk<SaveContext>("tasks:write:task:create", payload, by);
}

function updateTask(id: SaveContext["id"], title: string, by: SessionUser = admin) {
  return stack.http.writeOk<SaveContext>(
    "tasks:write:task:update",
    { id, version: 1, changes: { title } },
    by,
  );
}

function deleteTask(id: SaveContext["id"]) {
  return stack.http.writeOk<SaveContext>("tasks:write:task:delete", { id }, admin);
}

function listTasks(payload: Record<string, unknown> = {}) {
  return stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
    "tasks:query:task:list",
    payload,
    admin,
  );
}

// --- Create + Read ---

describe("create and read", () => {
  test("create returns SaveContext with isNew=true", async () => {
    const data = await createTask({ title: "Buy milk", description: "From the store" });

    expect(data.isNew).toBe(true);
    expect(data.id).toBeDefined();
    expect(data.data["title"]).toBe("Buy milk");
    expect(data.data["version"]).toBe(1);
  });

  test("detail returns created record", async () => {
    const created = await createTask({ title: "Read me back" });

    const detail = await stack.http.queryOk<Record<string, unknown>>(
      "tasks:query:task:detail",
      { id: created.id },
      admin,
    );

    expect(detail["title"]).toBe("Read me back");
    expect(detail["version"]).toBe(1);
  });

  test("boolean default applied", async () => {
    const created = await createTask({ title: "Defaults test" });

    expect(created.data["isArchived"]).toBe(false);
  });
});

// --- Update ---

describe("update", () => {
  test("update returns changes and previous", async () => {
    const created = await createTask({ title: "Before", status: "todo" });

    const updated = await updateTask(created.id, "After", user);

    expect(updated.isNew).toBe(false);
    expect(updated.changes).toEqual({ title: "After" });
    expect(updated.previous["title"]).toBe("Before");
    expect(updated.data["title"]).toBe("After");
    expect(updated.data["status"]).toBe("todo"); // unchanged field preserved
  });

  test("version increments on update", async () => {
    const created = await createTask({ title: "Versioned" });

    const updated = await updateTask(created.id, "V2");

    expect(updated.data["version"]).toBe(2);
  });
});

// --- Optimistic Locking ---

describe("optimistic locking", () => {
  test("stale version causes version_conflict", async () => {
    const created = await createTask({ title: "Lock me" });

    // First update succeeds
    await updateTask(created.id, "V2");

    // Second update with stale version=1 fails
    const error = await stack.http.writeErr(
      "tasks:write:task:update",
      { id: created.id, version: 1, changes: { title: "Stale" } },
      admin,
    );

    expectErrorIncludes(error, "version_conflict");
  });
});

// --- Soft Delete ---

describe("soft delete", () => {
  test("deleted record disappears from detail", async () => {
    const created = await createTask({ title: "Delete me" });

    await deleteTask(created.id);

    const detail = await stack.http.queryOk<null>(
      "tasks:query:task:detail",
      { id: created.id },
      admin,
    );
    expect(detail).toBeNull();
  });

  test("deleted record disappears from list", async () => {
    const created = await createTask({ title: "Unique-Del-List-Check" });

    await deleteTask(created.id);

    const list = await listTasks();
    expect(list.rows.some((r) => r["title"] === "Unique-Del-List-Check")).toBe(false);
  });
});

// --- List + Sort ---

describe("list and sort", () => {
  test("list returns rows", async () => {
    await createTask({ title: "List-A" });
    await createTask({ title: "List-B" });

    const list = await listTasks();
    expect(list.rows.length).toBeGreaterThanOrEqual(2);
  });

  test("sort by status ASC", async () => {
    await createTask({ title: "Sort-Z", status: "z-last" });
    await createTask({ title: "Sort-A", status: "a-first" });

    const list = await listTasks({ sort: "status", sortDirection: "asc" });

    const statuses = list.rows.map((r) => r["status"]).filter(Boolean) as string[];
    const sorted = [...statuses].sort();
    expect(statuses).toEqual(sorted);
  });
});

// --- Access Control ---

describe("access control", () => {
  test("User role can create", async () => {
    const data = await createTask({ title: "User task" }, user);
    expect(data.isNew).toBe(true);
  });

  test("User role cannot delete (Admin only)", async () => {
    const created = await createTask({ title: "Protected" });

    const error = await stack.http.writeErr("tasks:write:task:delete", { id: created.id }, user);
    expect(error.code).toBe("access_denied");
  });
});
