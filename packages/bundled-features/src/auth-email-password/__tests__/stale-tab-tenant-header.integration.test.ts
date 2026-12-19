// An old tab keeps sending the tenant it was opened in. When the cookie has moved to another
// tenant, the write must be refused and must save nothing in either tenant.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";

const noteEntity = createEntity({
  name: "note",
  table: "read_stale_tab_notes",
  fields: {
    title: createTextField({ personal: false, reason: "is_business_data", required: true }),
  },
});
const notesFeature = defineFeature("stale-tab-notes", (r) => {
  r.crud(noteEntity, {
    write: { access: { roles: ["User"] } },
    read: { access: { roles: ["User"] } },
    verbs: { update: false, delete: false },
  });
});

const CREATE = "stale-tab-notes:write:note:create";
const LIST = "stale-tab-notes:query:note:list";
const tenantA = testTenantId(11);
const tenantB = testTenantId(12);
const inA = createTestUser({ roles: ["User"], tenantId: tenantA });
const inB = createTestUser({ roles: ["User"], tenantId: tenantB });

let stack: TestStack;
beforeAll(async () => {
  stack = await setupTestStack({ features: [notesFeature], systemHooks: [] });
});
afterAll(async () => {
  await stack.cleanup();
});

const notesOf = async (user: typeof inA) =>
  (await stack.http.queryOk<{ rows: unknown[] }>(LIST, {}, user)).rows;

describe("a write from a tab that still names the old tenant", () => {
  test("is refused as tenant_mismatch and saves nothing in either tenant", async () => {
    const res = await stack.http.writeWithHeaders(CREATE, { title: "Stale" }, inB, {
      "X-Tenant": tenantA,
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; i18nKey?: string } };
    expect(body.error.code).toBe("tenant_mismatch");
    expect(body.error.i18nKey).toBe("auth.errors.tenantMismatch");
    expect(await notesOf(inA)).toHaveLength(0);
    expect(await notesOf(inB)).toHaveLength(0);
  });

  test("the same write with the matching tenant is saved", async () => {
    const res = await stack.http.writeWithHeaders(CREATE, { title: "Fresh" }, inB, {
      "X-Tenant": tenantB,
    });

    expect(res.status).toBe(200);
    expect(await notesOf(inB)).toHaveLength(1);
    expect(await notesOf(inA)).toHaveLength(0);
  });
});
