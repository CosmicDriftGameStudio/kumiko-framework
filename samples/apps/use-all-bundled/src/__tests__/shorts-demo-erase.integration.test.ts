// The shorts demo's customer:erase hands an id to the bundled forget-subject command, so it must
// only accept ids of customers of the caller's tenant and only for the roles that command allows.

import { describe, expect, test } from "bun:test";
import { createCryptoShreddingFeature } from "@cosmicdrift/kumiko-bundled-features/crypto-shredding";
import { createFieldApprovalFeature } from "@cosmicdrift/kumiko-bundled-features/field-approval";
import {
  colleagueOf,
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { CUSTOMER_ENTITY, SUPPLIER_ENTITY, shortsDemoFeature } from "../app/shorts-demo-feature";

const stack = setupTestStackForSuite(() => ({
  features: [
    createCryptoShreddingFeature(),
    createFieldApprovalFeature({ parents: [SUPPLIER_ENTITY, CUSTOMER_ENTITY] }),
    shortsDemoFeature,
  ],
}));
emptyStackBeforeEachTest(stack);
subjectKeysForEachTest();

const CUSTOMER = { name: "Katrin Lindner", email: "katrin@example.test", city: "Berlin" };
const ERASE = "shorts-demo:write:customer:erase";
const dpo = userOfNewTenant(["DataProtectionOfficer"]);
const tenantAdmin = colleagueOf(dpo, ["TenantAdmin"]);

const customerOf = (user: typeof dpo) =>
  stack.http.writeOk<{ id: string }>("shorts-demo:write:customer:create", CUSTOMER, user);
const forgottenEvents = () =>
  storedEvents(stack.db, { type: "crypto-shredding:event:subject-forgotten" });

describe("shorts-demo customer:erase", () => {
  test.each([
    ["the id of a user", 404, dpo, async () => tenantAdmin.id],
    ["an unknown id", 404, dpo, async () => crypto.randomUUID()],
    [
      "a customer of another tenant",
      404,
      dpo,
      async () => (await customerOf(userOfNewTenant(["DataProtectionOfficer"]))).id,
    ],
    ["a caller without the DPO role", 403, tenantAdmin, async () => (await customerOf(dpo)).id],
  ])("%s is refused with nothing forgotten", async (_case, status, caller, idOf) => {
    const { httpStatus } = await stack.http.writeErr(ERASE, { id: await idOf() }, caller);
    expect(httpStatus).toBe(status);
    expect(await forgottenEvents()).toEqual([]);
  });

  test("a customer of the tenant is forgotten by the DPO", async () => {
    await stack.http.writeOk(ERASE, { id: (await customerOf(dpo)).id }, dpo);
    expect(await forgottenEvents()).toHaveLength(1);
  });
});
