// Field Access Sample — Integration Test
// Proves: field-level read/write restrictions per role

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { EntityId, SaveContext } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { employeeFeature } from "../feature";

let stack: TestStack;

const adminUser = TestUsers.admin;
const accountingUser = createTestUser({ id: 2, roles: ["Accounting"] });
const employeeUser = createTestUser({ id: 3, roles: ["Employee"] });

beforeAll(async () => {
  stack = await setupTestStack({ features: [employeeFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

async function seedEmployee(): Promise<EntityId> {
  const data = await stack.http.writeOk<SaveContext>(
    "hr:write:employee:create",
    {
      name: "Test Employee",
      email: "test@company.de",
      salary: 75000,
      internalNotes: "Top performer",
    },
    adminUser,
  );
  return data.id;
}

describe("read access: field filtering per role", () => {
  test("Admin sees all fields", async () => {
    const id = await seedEmployee();
    const detail = await stack.http.queryOk<Record<string, unknown>>(
      "hr:query:employee:detail",
      { id },
      adminUser,
    );

    expect(detail["name"]).toBe("Test Employee");
    expect(detail["salary"]).toBe(75000);
    expect(detail["internalNotes"]).toBe("Top performer");
  });

  test("Accounting sees salary but not internalNotes", async () => {
    const id = await seedEmployee();
    const detail = await stack.http.queryOk<Record<string, unknown>>(
      "hr:query:employee:detail",
      { id },
      accountingUser,
    );

    expect(detail["name"]).toBe("Test Employee");
    expect(detail["salary"]).toBe(75000);
    expect(detail["internalNotes"]).toBeUndefined();
  });

  test("Employee sees neither salary nor internalNotes", async () => {
    const id = await seedEmployee();
    const detail = await stack.http.queryOk<Record<string, unknown>>(
      "hr:query:employee:detail",
      { id },
      employeeUser,
    );

    expect(detail["name"]).toBe("Test Employee");
    expect(detail["salary"]).toBeUndefined();
    expect(detail["internalNotes"]).toBeUndefined();
  });
});

describe("write access: field-level write restrictions", () => {
  test("Admin can write salary", async () => {
    const id = await seedEmployee();
    const updated = await stack.http.writeOk<SaveContext>(
      "hr:write:employee:update",
      {
        id,
        changes: { salary: 80000 },
        version: 1,
      },
      adminUser,
    );

    expect(updated.data["salary"]).toBe(80000);
  });

  test("Accounting cannot write salary (read-only)", async () => {
    const id = await seedEmployee();
    const error = await stack.http.writeErr(
      "hr:write:employee:update",
      {
        id,
        changes: { salary: 99999 },
        version: 1,
      },
      accountingUser,
    );

    expectErrorIncludes(error, "field_access_denied");
  });

  test("Employee cannot write salary", async () => {
    const id = await seedEmployee();
    const error = await stack.http.writeErr(
      "hr:write:employee:update",
      {
        id,
        changes: { salary: 1000000 },
        version: 1,
      },
      employeeUser,
    );

    expectErrorIncludes(error, "field_access_denied");
  });

  test("Employee can write unrestricted fields", async () => {
    const id = await seedEmployee();
    const updated = await stack.http.writeOk<SaveContext>(
      "hr:write:employee:update",
      {
        id,
        changes: { name: "Updated Name" },
        version: 1,
      },
      employeeUser,
    );

    expect(updated.data["name"]).toBe("Updated Name");
  });
});

describe("handler access", () => {
  test("only an Admin may call set-salary", async () => {
    const id = await seedEmployee();
    const payload = { id, version: 1, changes: { salary: 90000 } };

    const denied = await stack.http.writeErr("hr:write:employee:set-salary", payload, employeeUser);
    expect(denied.code).toBe("access_denied");

    const updated = await stack.http.writeOk<SaveContext>(
      "hr:write:employee:set-salary",
      payload,
      adminUser,
    );
    expect(updated.data["salary"]).toBe(90000);
  });
});
