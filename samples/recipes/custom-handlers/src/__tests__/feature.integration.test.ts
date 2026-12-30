// Custom Handlers Sample — Integration Test
// Proves: custom business logic in handlers, payload transformation, custom queries

// #region test-setup
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { SaveContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { counterFeature } from "../feature";

let stack: TestStack;

const admin = TestUsers.admin;
const user = createTestUser({ id: 2, roles: ["User"] });

beforeAll(async () => {
  stack = await setupTestStack({ features: [counterFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  stack.events.reset();
});

function createCounter(name: string, by: SessionUser = admin) {
  return stack.http.writeOk<SaveContext>("counters:write:counter:create", { name }, by);
}

async function createCounterId(name: string) {
  return String((await createCounter(name)).id);
}

function increment(id: SaveContext["id"], amount: number, by: SessionUser = user) {
  return stack.http.writeOk<SaveContext>("counters:write:counter:increment", { id, amount }, by);
}
// #endregion test-setup

function queryActive(minCount: number, by: SessionUser) {
  return stack.http.queryOk<{
    rows: Record<string, unknown>[];
    nextCursor: string | null;
    total?: number;
  }>("counters:query:counter:active", { minCount }, by);
}

// #region test-increment
describe("custom write handler: increment", () => {
  test("increment adds to existing count", async () => {
    const created = await createCounter("page-views");
    expect(created.data["count"]).toBe(0);

    const incremented = await increment(created.id, 5);

    expect(incremented.data["count"]).toBe(5);
    expect(incremented.data["lastIncrementedBy"]).toBe(`user:${user.id}`);
  });

  test("an archived counter rejects the increment and keeps its count", async () => {
    const id = await createCounterId("closed");
    await stack.http.writeOk("counters:write:counter:archive", { id }, admin);

    const error = await stack.http.writeErr(
      "counters:write:counter:increment",
      { id, amount: 1 },
      user,
    );

    expect(error.code).toBe("unprocessable");
    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: "counter_archived" });

    const counter = await stack.http.queryOk<Record<string, unknown>>(
      "counters:query:counter:detail",
      { id },
      admin,
    );
    expect(counter["count"]).toBe(0);
  });
});
// #endregion test-increment

describe("custom write handler: increment edge cases", () => {
  test("multiple increments accumulate", async () => {
    const created = await createCounter("clicks");

    await increment(created.id, 3);
    const result = await increment(created.id, 7);

    expect(result.data["count"]).toBe(10);
  });

  test("increment validates max amount", async () => {
    const created = await createCounter("guarded");

    const error = await stack.http.writeErr(
      "counters:write:counter:increment",
      {
        id: created.id,
        amount: 101,
      },
      user,
    );
    expectErrorIncludes(error, "validation");
  });

  test("increment on non-existent returns error", async () => {
    const error = await stack.http.writeErr(
      "counters:write:counter:increment",
      {
        id: "00000000-0000-4000-8000-000000000999",
        amount: 1,
      },
      user,
    );
    expect(error.code).toBe("not_found");
  });
});

describe("custom write handler: create-many", () => {
  test("creates every row with count 0", async () => {
    const { ids } = await stack.http.writeOk<{ ids: string[] }>(
      "counters:write:counter:create-many",
      { names: ["batch-a", "batch-b", "batch-c"] },
      admin,
    );
    expect(ids).toHaveLength(3);

    const names: unknown[] = [];
    for (const id of ids) {
      const row = await stack.http.queryOk<Record<string, unknown>>(
        "counters:query:counter:detail",
        { id },
        admin,
      );
      expect(row["count"]).toBe(0);
      names.push(row["name"]);
    }
    expect(names).toEqual(["batch-a", "batch-b", "batch-c"]);
  });

  test("an invalid name fails the whole batch and writes no row", async () => {
    const error = await stack.http.writeErr(
      "counters:write:counter:create-many",
      { names: ["ok", ""] },
      admin,
    );
    expectErrorIncludes(error, "validation");

    const active = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      "counters:query:counter:active",
      { minCount: 0 },
      admin,
    );
    expect(active.rows.map((row) => row["name"])).not.toContain("ok");
  });
});

describe("custom write handler: reset", () => {
  test("reset sets count back to zero", async () => {
    const created = await createCounter("resettable");

    await increment(created.id, 42);

    const reset = await stack.http.writeOk<SaveContext>(
      "counters:write:counter:reset",
      {
        id: created.id,
      },
      admin,
    );

    expect(reset.data["count"]).toBe(0);
    expect(reset.data["lastIncrementedBy"]).toBe("");
  });

  test("only Admin can reset", async () => {
    const created = await createCounter("admin-only-reset");

    const error = await stack.http.writeErr(
      "counters:write:counter:reset",
      {
        id: created.id,
      },
      user,
    );
    expect(error.code).toBe("access_denied");
  });
});

describe("custom query handler: active counters", () => {
  // Own tenants: the total assertions would otherwise count counters created by other tests.
  const activeAdmin = createTestUser({ roles: ["Admin"], tenantId: testTenantId(11) });
  const activeUser = createTestUser({ id: 2, roles: ["User"], tenantId: testTenantId(11) });
  const otherAdmin = createTestUser({ roles: ["Admin"], tenantId: testTenantId(12) });

  test("filters counters by minimum count", async () => {
    const c1 = await createCounter("active-a", activeAdmin);
    const c2 = await createCounter("active-b", activeAdmin);
    await createCounter("inactive", activeAdmin);

    await increment(c1.id, 10, activeUser);
    await increment(c2.id, 5, activeUser);

    const result = await queryActive(5, activeAdmin);

    const names = result.rows.map((r) => r["name"]);
    expect(names).toContain("active-a");
    expect(names).toContain("active-b");
    expect(names).not.toContain("inactive");
    expect(result.total).toBe(2);
  });

  test("total and nextCursor describe the full filtered set", async () => {
    for (const name of ["total-a", "total-b", "total-c"]) {
      const created = await createCounter(name, otherAdmin);
      await increment(created.id, 1, otherAdmin);
    }
    await createCounter("total-untouched", otherAdmin);

    const result = await queryActive(1, otherAdmin);

    expect(result.rows).toHaveLength(3);
    expect(result.total).toBe(3);
    expect(result.nextCursor).toBeNull();
  });
});

describe("named verbs and history", () => {
  type HistoryEntry = { verb: string; at: string };

  function historyOf(id: string): Promise<HistoryEntry[] | null> {
    return stack.http.queryOk<HistoryEntry[] | null>(
      "counters:query:counter:history",
      { id },
      admin,
    );
  }

  test("history lists lifecycle and verb events in order", async () => {
    const id = await createCounterId("verb-history");
    await increment(id, 1, admin);
    await stack.http.writeOk("counters:write:counter:archive", { id }, admin);

    expect((await historyOf(id))?.map((entry) => entry.verb)).toEqual([
      "created",
      "updated",
      "archived",
    ]);
  });

  test("archiving twice is an invalid transition", async () => {
    const id = await createCounterId("archive-twice");
    await stack.http.writeOk("counters:write:counter:archive", { id }, admin);

    const error = await stack.http.writeErr("counters:write:counter:archive", { id }, admin);

    expectErrorIncludes(error, "invalid_transition");
  });

  test("reset writes the reset verb", async () => {
    const id = await createCounterId("verb-reset");
    await stack.http.writeOk("counters:write:counter:reset", { id }, admin);

    expect((await historyOf(id))?.map((entry) => entry.verb)).toEqual(["created", "reset"]);
  });

  test("as-of the created event shows the counter as it was", async () => {
    const id = await createCounterId("as-of");
    await increment(id, 7, admin);
    const createdAt = (await historyOf(id))?.find((entry) => entry.verb === "created")?.at;
    if (createdAt === undefined) throw new Error("expected a created entry");

    const rows = await stack.http.queryOk<Record<string, unknown>[]>(
      "counters:query:counter:as-of",
      { asOf: createdAt },
      admin,
    );

    const row = rows.find((candidate) => candidate["id"] === id);
    expect(row?.["count"]).toBe(0);
    expect(row?.["status"]).toBe("open");
  });
});

describe("dispatchOnly query", () => {
  test("/api/query answers 404 for the dispatchOnly query", async () => {
    const id = await createCounterId("dispatch-only-hidden");

    const error = await stack.http.queryErr(
      "counters:query:counter:last-incremented-by",
      { id },
      user,
    );

    expect(error.code).toBe("not_found");
    expect(error.httpStatus).toBe(404);
  });

  test("the calling handler reads it through ctx.dispatch.query", async () => {
    const id = await createCounterId("dispatch-only-caller");
    await increment(id, 1);

    const mine = await stack.http.queryOk<{ incrementedByMe: boolean }>(
      "counters:query:counter:incremented-by-me",
      { id },
      user,
    );
    const notAdmins = await stack.http.queryOk<{ incrementedByMe: boolean }>(
      "counters:query:counter:incremented-by-me",
      { id },
      admin,
    );

    expect(mine.incrementedByMe).toBe(true);
    expect(notAdmins.incrementedByMe).toBe(false);
  });
});
