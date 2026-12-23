import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createTestDb,
  createTestRedis,
  type TestDb,
  type TestRedis,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { buildServer } from "../api/server.ts";
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import {
  createEntity,
  createNumberField,
  createRegistry,
  createTextField,
  defineFeature,
  type SessionUser,
} from "../engine/index.ts";
import { createTestUser, TestUsers } from "../seeding/seed-users.ts";

// --- Entity with field-level access ---

const employeeEntity = createEntity({
  name: "employee",
  table: "fa_employees",
  fields: {
    email: createTextField({ personal: false, reason: "test_fixture", required: true }),
    firstName: createTextField({ personal: false, reason: "test_fixture" }),
    salary: createNumberField({ access: { read: ["Admin", "Accounting"], write: ["Admin"] } }),
    notes: createTextField({
      personal: false,
      reason: "test_fixture",
      access: { read: ["Admin"], write: ["Admin"] },
    }),
  },
});

const employeeTable = buildEntityTable(employeeEntity);
const employees = createEventStoreExecutor(employeeTable, employeeEntity, {
  entityName: "employee",
});

// --- Test infra ---

const JWT_SECRET = "field-access-test-secret-minimum-32-chars!!";

let testDb: TestDb;
let testRedis: TestRedis;
let app: ReturnType<typeof buildServer>["app"];
let jwt: ReturnType<typeof buildServer>["jwt"];

const adminUser = TestUsers.admin;
const accountingUser = createTestUser({ id: 2, roles: ["Accounting"] });
const employeeUser = createTestUser({ id: 3, roles: ["Employee"] });

beforeAll(async () => {
  testDb = await createTestDb();
  testRedis = await createTestRedis();

  await unsafeCreateEntityTable(testDb.db, employeeEntity);

  const access = { roles: ["Admin", "Accounting", "Employee"] };
  const feature = defineFeature("employees", (r) => {
    r.entity(employeeEntity);

    r.writeHandler({
      name: "employee:create",
      schema: z.object({
        email: z.string(),
        firstName: z.string().optional(),
        salary: z.number().optional(),
        notes: z.string().optional(),
      }),
      handler: async (event, ctx) => employees.create(event.payload, event.user, ctx.db),
      access,
    });
    r.writeHandler({
      name: "employee:update",
      schema: z.object({
        id: z.uuid(),
        version: z.number().optional(),
        changes: z.record(z.string(), z.unknown()),
      }),
      handler: async (event, ctx) => employees.update(event.payload, event.user, ctx.db),
      access,
    });
    r.queryHandler({
      name: "employee:detail",
      schema: z.object({ id: z.uuid() }),
      handler: async (query, ctx) => employees.detail(query.payload, query.user, ctx.db),
      access,
    });
  });

  const registry = createRegistry([feature]);
  const server = buildServer({
    registry,
    context: { db: testDb.db, redis: testRedis.redis },
    jwtSecret: JWT_SECRET,
  });
  app = server.app;
  jwt = server.jwt;
});

afterAll(async () => {
  await testDb.cleanup();
  await testRedis.cleanup();
});

async function req(method: string, path: string, user: SessionUser, body?: unknown) {
  const token = await jwt.sign(user);
  const init: RequestInit = {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  };
  if (body) init.body = JSON.stringify(body);
  return app.request(path, init);
}

async function write(user: SessionUser, verb: "create" | "update", payload: object) {
  const type = `employees:write:employee:${verb}`;
  return (await req("POST", "/api/write", user, { type, payload })).json();
}

const update = (user: SessionUser, id: number, changes: object) =>
  write(user, "update", { id, changes, version: 1 });

// Seed a record as Admin (has all field access)
async function seedEmployee(): Promise<number> {
  const res = await write(adminUser, "create", {
    email: "test@test.de",
    firstName: "Test",
    salary: 75000,
    notes: "Internal note",
  });
  return res.data.id;
}

describe("field-level read access", () => {
  let employeeId: number;

  beforeAll(async () => {
    employeeId = await seedEmployee();
  });

  test.each<[string, SessionUser, number | undefined, string | undefined]>([
    ["Admin sees all fields", adminUser, 75000, "Internal note"],
    ["Accounting sees salary but not notes", accountingUser, 75000, undefined],
    ["Employee sees neither salary nor notes", employeeUser, undefined, undefined],
  ])("%s", async (_name, user, salary, notes) => {
    const res = await (
      await req("POST", "/api/query", user, {
        type: "employees:query:employee:detail",
        payload: { id: employeeId },
      })
    ).json();

    expect(res.data["email"]).toBe("test@test.de");
    expect(res.data["firstName"]).toBe("Test");
    expect(res.data["salary"]).toBe(salary);
    expect(res.data["notes"]).toBe(notes);
  });
});

function expectSalaryDenied(res: { isSuccess?: boolean; error?: Record<string, unknown> }) {
  expect(res.isSuccess).toBe(false);
  expect(res.error?.["code"]).toBe("access_denied");
  expect(res.error?.["details"]).toMatchObject({
    reason: "field_access_denied",
    field: "salary",
  });
}

describe("field-level write access", () => {
  test("Admin can update salary", async () => {
    const res = await update(adminUser, await seedEmployee(), { salary: 80000 });
    expect(res.isSuccess).toBe(true);
  });

  test("Employee can update firstName", async () => {
    const res = await update(employeeUser, await seedEmployee(), { firstName: "Updated" });
    expect(res.isSuccess).toBe(true);
    expect(res.data.data["firstName"]).toBe("Updated");
  });

  test.each<[string, SessionUser, number]>([
    ["Employee cannot update salary — error", employeeUser, 999999],
    ["Accounting cannot update salary (only read)", accountingUser, 60000],
  ])("%s", async (_name, user, salary) => {
    expectSalaryDenied(await update(user, await seedEmployee(), { salary }));
  });

  test("Employee cannot create with salary — error", async () => {
    const payload = { email: "new@test.de", salary: 50000 };
    expectSalaryDenied(await write(employeeUser, "create", payload));
  });
});
