// The ai-calls list is admin-only unless the app names more reader roles; screen and query agree.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { AI_CALLS_SCREEN_ID } from "../connections/ai-calls-screen.ts";
import { createAiFoundationFeature } from "../feature.ts";

const AI_CALLS_QUERY = "ai-foundation:query:ai-calls";
const approver = createTestUser({ id: 5, tenantId: testTenantId(1), roles: ["BuyerApprover"] });
const otherRole = createTestUser({ id: 6, tenantId: testTenantId(1), roles: ["BuyerViewer"] });
const tenantAdmin = createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["TenantAdmin"] });

function startStack(readerRoles: readonly string[]): Promise<TestStack> {
  return setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAiFoundationFeature({ aiCalls: { readerRoles } }),
    ],
  });
}

describe("aiCalls.readerRoles", () => {
  let withReaders: TestStack;
  let withoutReaders: TestStack;
  beforeAll(async () => {
    withReaders = await startStack(["BuyerApprover"]);
    withoutReaders = await startStack([]);
  });
  afterAll(async () => {
    await withReaders.cleanup();
    await withoutReaders.cleanup();
  });

  test("the extra role reads the calls of its tenant, a role not named gets 403", async () => {
    const result = await withReaders.http.queryOk<{ rows: readonly unknown[] }>(
      AI_CALLS_QUERY,
      {},
      approver,
    );
    expect(result.rows).toEqual([]);
    const denied = await withReaders.http.queryErr(AI_CALLS_QUERY, {}, otherRole);
    expect(denied.httpStatus).toBe(403);
  });

  test("the extra role cannot read another tenant through tenantIdOverride", async () => {
    const denied = await withReaders.http.queryErr(
      AI_CALLS_QUERY,
      { tenantIdOverride: testTenantId(2) },
      approver,
    );
    expect(denied.httpStatus).toBe(403);
  });

  test("without the option the extra role gets 403 and the TenantAdmin still reads", async () => {
    const denied = await withoutReaders.http.queryErr(AI_CALLS_QUERY, {}, approver);
    expect(denied.httpStatus).toBe(403);
    await withoutReaders.http.queryOk(AI_CALLS_QUERY, {}, tenantAdmin);
  });

  test("the screen carries the same roles as the query", () => {
    const feature = createAiFoundationFeature({ aiCalls: { readerRoles: ["BuyerApprover"] } });
    expect(feature.screens[AI_CALLS_SCREEN_ID]?.access).toEqual({
      roles: ["TenantAdmin", "SystemAdmin", "BuyerApprover"],
    });
  });
});
