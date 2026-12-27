// ad-reward-claim through the real user-data-rights pipeline: runUserExport (Art. 20) and
// runForgetCleanup (Art. 17), with the claims created by the real start-claim handler.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/testing";
import { USER_STATUS, userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import {
  runForgetCleanup,
  runUserExport,
} from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { entityTableFromRegistry, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { createTenantDb, seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { AdRewardHandlers, CLAIM_ENTITY_NAME } from "../constants.ts";
import { adRewardClaimEntity } from "../entity.ts";
import { setupDataRightsStack } from "./user-data-rights-stack.ts";

const SYSTEM_TENANT = "00000000-0000-4000-8000-000000000001";

let stack: TestStack;
let tenantCounter = 710;

beforeAll(async () => {
  stack = await setupDataRightsStack();
});

afterAll(async () => {
  await stack.cleanup();
});

type UserStatus = (typeof USER_STATUS)[keyof typeof USER_STATUS];

// One tenant with two players that each started one claim; the first one has the given status.
async function seedTenantWithTwoClaimants(leavingStatus: UserStatus) {
  tenantCounter += 1;
  const tenantId = testTenantId(tenantCounter);
  const leaving = createTestUser({ id: tenantCounter * 10 + 1, roles: ["User"], tenantId });
  const staying = createTestUser({ id: tenantCounter * 10 + 2, roles: ["User"], tenantId });
  for (const [player, status] of [
    [leaving, leavingStatus],
    [staying, USER_STATUS.Active],
  ] as const) {
    await seedTenantMembership(stack.db, { userId: player.id, tenantId, roles: ["User"] });
    await seedRowViaEventStore(stack.db, userTable, {
      id: player.id,
      tenantId: SYSTEM_TENANT,
      email: `user-${player.id}@example.com`,
      passwordHash: "hashed",
      displayName: `User ${player.id}`,
      locale: "de",
      emailVerified: true,
      roles: '["Member"]',
      status,
      ...(status === USER_STATUS.DeletionRequested
        ? { gracePeriodEnd: getTemporal().Instant.fromEpochMilliseconds(Date.now() - 60_000) }
        : {}),
    });
    await stack.http.writeOk(AdRewardHandlers.startClaim, { placement: "single" }, player);
  }
  return { tenantId, leaving, staying };
}

async function storedClaimUserIds(tenantId: ReturnType<typeof testTenantId>) {
  const tenantDb = createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test inspects which claims survive the forget run",
  });
  const table = entityTableFromRegistry(stack.registry, CLAIM_ENTITY_NAME, adRewardClaimEntity);
  return (await selectMany<{ userId: string }>(tenantDb, table, { tenantId })).map(
    (row) => row.userId,
  );
}

describe("ad-reward-claim in the user-data-rights pipeline", () => {
  test("the user export carries the user's claims under ad-reward-claim and nobody else's", async () => {
    const { tenantId, leaving } = await seedTenantWithTwoClaimants(USER_STATUS.Active);

    const bundle = await runUserExport({
      db: stack.db,
      registry: stack.registry,
      userId: leaving.id,
      now: getTemporal().Now.instant(),
    });

    const section = bundle.tenants.find((tenant) => tenant.tenantId === tenantId);
    const claims = section?.entities.find((snippet) => snippet.entity === CLAIM_ENTITY_NAME);
    expect(claims?.rows).toHaveLength(1);
    expect(claims?.rows[0]).toMatchObject({ userId: leaving.id });
  });

  test("forgetting a user removes only that user's claims", async () => {
    const { tenantId, leaving, staying } = await seedTenantWithTwoClaimants(
      USER_STATUS.DeletionRequested,
    );

    const result = await runForgetCleanup({
      db: stack.db,
      registry: stack.registry,
      now: getTemporal().Now.instant(),
    });

    expect(result.errors).toEqual([]);
    expect(result.processedUserIds).toContain(leaving.id);
    expect(await storedClaimUserIds(tenantId)).toEqual([staying.id]);
  });
});
