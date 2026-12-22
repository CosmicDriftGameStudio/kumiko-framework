// Forgetting an operator: holds and address blocks stay, their id on them goes.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createTenantDataDestroyDb,
  createTenantDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { setAddressBlock } from "../../delivery/address-block.ts";
import { DeliveryHandlers, DeliveryQueries } from "../../delivery/constants.ts";
import {
  createDeliveryFeature,
  deliveryHoldsTable,
  notificationAddressBlocksTable,
} from "../../delivery/index.ts";
import { notificationPolicyTenantDestroyHook } from "../../delivery/policy-tenant-destroy.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { createUserFeature, userTable } from "../../user/index.ts";
import {
  addressBlockDeleteHook,
  deliveryHoldDeleteHook,
  deliveryHoldExportHook,
} from "../hooks/delivery-operator.userdata-hook.ts";

const TENANT = testTenantId(995);
const operator = createTestUser({ roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });

let stack: TestStack;

beforeAll(async () => {
  configurePiiSubjectKms(new InMemoryKmsAdapter());
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createUserFeature(),
      createDeliveryFeature(),
    ],
  });
  await unsafePushTables(stack.db, {
    deliveryHoldsTable,
    notificationAddressBlocksTable,
    userTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

function ctx() {
  return {
    db: createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" }),
    registry: stack.registry,
    tenantId: TENANT,
    userId: operator.id,
  };
}

describe("delivery operator userData-hooks", () => {
  test("the id of the operator leaves a hold they set and released", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      DeliveryHandlers.holdDelivery,
      { everything: true, reason: "Provider incident" },
      operator,
    );
    await stack.http.writeOk(DeliveryHandlers.releaseHold, { id, mode: "discard" }, operator);
    expect((await deliveryHoldExportHook(ctx()))?.rows).toEqual([
      expect.objectContaining({ id, set: true, released: true }),
    ]);

    await deliveryHoldDeleteHook(ctx(), "delete");

    const [row] = await selectMany<{ setByUserId: string | null; releasedByUserId: string | null }>(
      stack.db,
      deliveryHoldsTable,
      { id },
    );
    expect(row).toMatchObject({ setByUserId: null, releasedByUserId: null });
  });

  test("the id of the operator leaves an address block they lifted", async () => {
    const db = createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" });
    const block = { tenantId: TENANT, addressHash: "hash-995" };
    await setAddressBlock(db, { ...block, active: true, liftedBy: null });
    await setAddressBlock(db, { ...block, active: false, liftedBy: operator.id });

    await addressBlockDeleteHook(ctx(), "delete");

    const [row] = await selectMany<{ liftedBy: string | null; active: boolean }>(
      stack.db,
      notificationAddressBlocksTable,
      { tenantId: TENANT },
    );
    expect(row).toMatchObject({ liftedBy: null, active: false });
  });
});

describe("delivery holds at tenant destroy", () => {
  test("forgets the reasons of the destroyed tenant's holds and keeps the others", async () => {
    const destroyed = testTenantId(996);
    const kept = testTenantId(997);
    const ids: string[] = [];
    for (const [heldTenantId, reason] of [
      [destroyed, "Ms Example complained"],
      [kept, "Provider incident elsewhere"],
    ]) {
      const { id } = await stack.http.writeOk<{ id: string }>(
        DeliveryHandlers.holdDelivery,
        { heldTenantId, reason },
        operator,
      );
      ids.push(id);
    }

    await notificationPolicyTenantDestroyHook({
      db: createTenantDataDestroyDb({ db: stack.db, tenantId: destroyed }),
      registry: stack.registry,
      tenantId: destroyed,
    });

    const listed = await stack.http.queryOk<{
      rows: { id: string; reason: string; reasonText: string }[];
    }>(DeliveryQueries.holds, {}, operator);
    const rowOf = (id: string | undefined) => listed.rows.find((row) => row.id === id);
    expect(rowOf(ids[0])?.reason).toBe("");
    expect(rowOf(ids[0])?.reasonText).not.toContain("erased");
    expect(rowOf(ids[1])?.reason).toBe("Provider incident elsewhere");
  });
});
