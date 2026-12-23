import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { z } from "zod";
import { accessControlFeature, projectTable, taskTable } from "../feature";

let stack: TestStack;
const admin = TestUsers.admin; // { id: 1, tenantId: 1, roles: ["Admin"] }
const user = TestUsers.user; // { id: 2, tenantId: 1, roles: ["User"] }

beforeAll(async () => {
  stack = await setupTestStack({ features: [accessControlFeature] });
});

afterAll(async () => {
  await stack?.cleanup();
});

const ownerId = "11111111-0000-4000-8000-000000000001";

async function createProject(name: string) {
  const proj = await stack.http.writeOk<{ data: { id: string } }>(
    "access-control:write:project:create",
    { name, ownerId },
    admin,
  );
  return proj.data.id;
}

function createTask(title: string, projectId: string, by: SessionUser = user) {
  return stack.http.writeOk<{ data: { id: string } }>(
    "access-control:write:task:create",
    { title, projectId },
    by,
  );
}

async function expectRejected(type: string, payload: Record<string, unknown>, code: string) {
  const error = await stack.http.writeErr(type, payload, user);
  expect(error.code).toBe(code);
}

describe("default-deny: refuses handlers without access", () => {
  test("throws at registration when a handler lacks an access rule", () => {
    // `access` is required since fw#2855 — the registrar throws before validateBoot ever runs.
    expect(() =>
      defineFeature("broken-feature", (r) => {
        // @ts-expect-error — No { access: ... }: registration must reject this.
        r.writeHandler({
          name: "forgotAccess",
          schema: z.object({ name: z.string() }),
          handler: async () => ({
            isSuccess: true as const,
            data: {},
          }),
        });
      }),
    ).toThrow(
      /\[Feature broken-feature\] r\.writeHandler\(\{ name: "forgotAccess" \}\) requires an access rule/,
    );
  });
});

describe("role-based vs openToAll", () => {
  test("Admin-only handler rejects a User caller with access_denied", async () => {
    await expectRejected(
      "access-control:write:project:create",
      { name: "Rejected", ownerId },
      "access_denied",
    );
  });

  test("Admin-only handler accepts an Admin caller", async () => {
    await createProject("Alpha");
  });

  test("openToAll handler accepts any authenticated user", async () => {
    await createTask("User's task", await createProject("Shared"));
  });
});

describe("auto-indices from relations", () => {
  test("task table has an index on project_id because of the belongsTo relation", () => {
    const names = taskTable.indexes.map((i) => i.name);

    expect(names).toContain("read_ac_tasks_tenant_id_idx");
    expect(names).toContain("read_ac_tasks_project_id_idx");
  });

  test("project table has only the tenant_id index (no belongsTo relations)", () => {
    expect(projectTable.indexes.map((i) => i.name)).toEqual(["read_ac_projects_tenant_id_idx"]);
  });
});

describe("optimistic locking: version required in update schema", () => {
  test("update without version fails schema validation before reaching the crud executor", async () => {
    const created = await createTask("Needs version", await createProject("VersionedProject"));

    // Missing `version` — schema rejects before any DB call.
    await expectRejected(
      "access-control:write:task:update",
      { id: created.data.id, changes: { title: "Updated" } },
      "validation_error",
    );
  });

  test("update with correct version succeeds", async () => {
    const created = await createTask("Task v1", await createProject("VersionedOk"));

    await stack.http.writeOk(
      "access-control:write:task:update",
      { id: created.data.id, version: 1, changes: { title: "Task v2" } },
      user,
    );
  });
});

// Ensures this sample is wired through the full stack — if any of its
// handlers regress to missing access or broken schemas, boot or this list
// query will fail loudly.
describe("end-to-end", () => {
  test("list returns seeded tasks across users", async () => {
    const projectId = await createProject("ListTarget");
    await createTask("t1", projectId);
    await createTask("t2", projectId, admin);

    const list = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      "access-control:query:task:list",
      {},
      user,
    );
    expect(list.rows.length).toBeGreaterThanOrEqual(2);
  });
});
