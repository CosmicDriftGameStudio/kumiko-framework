// The shorts demo's customer:erase hands an id to the bundled forget-subject command, so it must
// only accept ids of customers of the caller's tenant and only for the roles that command allows.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createCryptoShreddingFeature } from "@cosmicdrift/kumiko-bundled-features/crypto-shredding";
import { createFieldApprovalFeature } from "@cosmicdrift/kumiko-bundled-features/field-approval";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId, testUserId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { resetPiiSubjectKmsForTests, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { CUSTOMER_ENTITY, SUPPLIER_ENTITY, shortsDemoFeature } from "../app/shorts-demo-feature";

const TENANT = testTenantId(1);
const dpo = createTestUser({
  id: testUserId(1),
  tenantId: TENANT,
  roles: ["DataProtectionOfficer"],
});
const tenantAdmin = createTestUser({ id: testUserId(2), tenantId: TENANT, roles: ["TenantAdmin"] });
const OTHER_USER_ID = testUserId(3);

const CUSTOMER_CREATE = "shorts-demo:write:customer:create";
const CUSTOMER_ERASE = "shorts-demo:write:customer:erase";
const SUBJECT_FORGOTTEN = "crypto-shredding:event:subject-forgotten";

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createCryptoShreddingFeature(),
      createFieldApprovalFeature({ parents: [SUPPLIER_ENTITY, CUSTOMER_ENTITY] }),
      shortsDemoFeature,
    ],
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [eventsTable]);
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

async function forgottenEventCount(): Promise<number> {
  const events = await selectMany(stack.db, eventsTable, { type: SUBJECT_FORGOTTEN });
  return events.length;
}

describe("shorts-demo customer:erase", () => {
  test("an id that is no customer is rejected and nothing is forgotten", async () => {
    const err = await stack.http.writeErr(CUSTOMER_ERASE, { id: OTHER_USER_ID }, dpo);
    expect(err.httpStatus).toBe(404);
    expect(await forgottenEventCount()).toBe(0);
  });

  test("an unknown uuid is rejected the same way", async () => {
    const err = await stack.http.writeErr(CUSTOMER_ERASE, { id: generateId() }, dpo);
    expect(err.httpStatus).toBe(404);
    expect(await forgottenEventCount()).toBe(0);
  });

  test("a tenant admin without the DPO role is refused", async () => {
    const err = await stack.http.writeErr(CUSTOMER_ERASE, { id: OTHER_USER_ID }, tenantAdmin);
    expect(err.httpStatus).toBe(403);
    expect(await forgottenEventCount()).toBe(0);
  });

  test("a customer of the tenant is forgotten by the DPO", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      CUSTOMER_CREATE,
      { name: "Katrin Lindner", email: "katrin@example.test", city: "Berlin" },
      dpo,
    );
    await stack.http.writeOk(CUSTOMER_ERASE, { id: created.id }, dpo);
    expect(await forgottenEventCount()).toBe(1);
  });
});
