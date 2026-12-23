import { beforeEach, describe, expect, test } from "bun:test";
import { createInMemorySearchAdapter } from "../in-memory-adapter.ts";
import type { SearchAdapter } from "../types.ts";

const TENANT = "00000000-0000-4000-8000-000000000001";
let adapter: SearchAdapter;

beforeEach(async () => {
  adapter = createInMemorySearchAdapter();
  await adapter.configure(TENANT, {
    searchableFields: ["email", "firstName", "lastName", "_roles", "_department"],
    rankingFields: ["email", "firstName", "lastName", "_roles", "_department"],
  });
});

const OTHER_TENANT = "00000000-0000-4000-8000-000000000002";
type Fields = Record<string, string>;

const doc = (entityType: string, entityId: number, weight: number, fields: Fields) => ({
  entityType,
  entityId,
  weight,
  fields,
});
const user = (entityId: number, fields: Fields, weight = 1) =>
  doc("user", entityId, weight, fields);
const add = async (...docs: ReturnType<typeof doc>[]) => {
  for (const d of docs) await adapter.index(TENANT, d);
};

describe("basic search", () => {
  test("finds by field value", async () => {
    await add(
      user(1, { email: "marc@test.de", firstName: "Marc" }, 10),
      user(2, { email: "anna@test.de", firstName: "Anna" }, 10),
    );

    const results = await adapter.search(TENANT, "marc");
    expect(results).toHaveLength(1);
    expect(results[0]?.entityId).toBe(1);
  });

  test("search is case-insensitive", async () => {
    await add(user(1, { firstName: "Marc" }));

    expect(await adapter.search(TENANT, "MARC")).toHaveLength(1);
    expect(await adapter.search(TENANT, "marc")).toHaveLength(1);
  });

  test("returns empty for no matches", async () => {
    await add(user(1, { firstName: "Marc" }));
    expect(await adapter.search(TENANT, "nonexistent")).toEqual([]);
  });
});

describe("partial matching", () => {
  test.each<[string, Fields, string]>([
    ["prefix", { firstName: "Alexander" }, "alex"],
    ["substring in email", { email: "marc.weber@company.de" }, "weber"],
  ])("finds by %s", async (_how, fields, query) => {
    await add(user(1, fields));
    expect(await adapter.search(TENANT, query)).toHaveLength(1);
  });
});

describe("tenant isolation", () => {
  test("tenant 1 cannot see tenant 2 data", async () => {
    await adapter.configure(OTHER_TENANT, { searchableFields: ["firstName"] });
    await adapter.index(TENANT, user(1, { firstName: "Marc" }));
    await adapter.index(OTHER_TENANT, user(2, { firstName: "Marc" }));

    const t1 = await adapter.search(TENANT, "marc");
    const t2 = await adapter.search(OTHER_TENANT, "marc");

    expect(t1).toHaveLength(1);
    expect(t1[0]?.entityId).toBe(1);
    expect(t2).toHaveLength(1);
    expect(t2[0]?.entityId).toBe(2);
  });
});

describe("list search (filterType)", () => {
  test("filters by entity type", async () => {
    await add(user(1, { firstName: "Marc" }, 10), doc("role", 1, 1, { firstName: "Marc Admin" }));

    const users = await adapter.search(TENANT, "marc", { filterType: "user" });
    const roles = await adapter.search(TENANT, "marc", { filterType: "role" });

    expect(users).toHaveLength(1);
    expect(users[0]?.entityType).toBe("user");
    expect(roles).toHaveLength(1);
    expect(roles[0]?.entityType).toBe("role");
  });
});

describe("global search (no filterType)", () => {
  test("returns all entity types sorted by weight", async () => {
    await add(user(1, { firstName: "Admin" }, 10), doc("role", 1, 1, { firstName: "Admin Role" }));

    const results = await adapter.search(TENANT, "admin");
    // User (weight 10) should rank before Role (weight 1)
    expect(results.map((r) => r.entityType)).toEqual(["user", "role"]);
  });
});

describe("searchWeight scoring", () => {
  test("higher weight entity ranks first", async () => {
    await add(
      doc("vehicle", 1, 10, { firstName: "BMW 320i" }),
      doc("workshop", 1, 5, { firstName: "BMW Werkstatt" }),
      doc("role", 1, 1, { firstName: "BMW Fleet Manager" }),
    );

    const results = await adapter.search(TENANT, "bmw");
    expect(results.map((r) => r.entityType).slice(0, 3)).toEqual(["vehicle", "workshop", "role"]);
  });
});

describe("resolved relation data", () => {
  test.each<[string, Fields, string]>([
    ["role name via _roles", { firstName: "Marc", _roles: "Admin, Developer" }, "developer"],
    ["department name via _department", { _department: "Marketing" }, "marketing"],
  ])("finds user by %s field", async (_how, fields, query) => {
    await add(user(1, { email: "marc@test.de", ...fields }, 10));

    const results = await adapter.search(TENANT, query);
    expect(results).toHaveLength(1);
    expect(results[0]?.entityId).toBe(1);
  });
});

describe("remove", () => {
  test("removes document from search", async () => {
    await add(user(1, { firstName: "Marc" }));
    await adapter.remove(TENANT, "user", 1);
    expect(await adapter.search(TENANT, "marc")).toEqual([]);
  });
});

describe("limit", () => {
  test("respects limit", async () => {
    for (let i = 1; i <= 10; i++) await add(user(i, { firstName: `User${i}`, lastName: "Same" }));
    const results = await adapter.search(TENANT, "same", { limit: 3 });
    expect(results).toHaveLength(3);
  });
});

describe("dropAllIndexes", () => {
  test("empties every tenant and returns how many were dropped", async () => {
    const marc = user(1, { firstName: "Marc" });
    await adapter.index(TENANT, marc);
    await adapter.index(OTHER_TENANT, marc);
    expect(await adapter.search(TENANT, "marc")).toHaveLength(1);

    expect(await adapter.dropAllIndexes?.()).toBe(2);

    expect(await adapter.search(TENANT, "marc")).toEqual([]);
    expect(await adapter.search(OTHER_TENANT, "marc")).toEqual([]);
  });
});
