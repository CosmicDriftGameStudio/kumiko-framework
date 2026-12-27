// ad-reward-claim GDPR hooks (Art. 20 export / Art. 17 erasure), per user via userId. Claims are
// created through the real start-claim handler; the hooks must only ever touch the requesting
// user's own claims, under both strategies.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createTenantDb,
  entityTableFromRegistry,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type UserDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { AdRewardHandlers, CLAIM_ENTITY_NAME } from "../constants.ts";
import { adRewardClaimEntity } from "../entity.ts";
import { createAdReward } from "../feature.ts";
import {
  adRewardClaimDeleteHook,
  adRewardClaimExportHook,
} from "../hooks/ad-reward-claim.userdata-hook.ts";
import { forgetAdClaims } from "../index.ts";

const ads = createAdReward({
  placements: {
    single: {
      limit: { max: 5, per: "day" },
      cooldownSeconds: 0,
      adUnitIds: { ios: null, android: "ca-app-pub-3940256099942544/5224354917" },
    },
  },
  rewards: { single: async () => undefined },
});

// An app without user-data-rights erases from its own handler.
const eraseFeature = defineFeature("account-erasure", (r) => {
  r.requires({ features: ["ad-reward"] });
  r.writeHandler({
    name: "erase-ads",
    schema: z.object({}),
    access: { roles: ["User"] },
    agent: { expose: false, risk: "high" },
    handler: async (event, ctx) => {
      await forgetAdClaims(ctx, event.user.id);
      return { isSuccess: true as const, data: {} };
    },
  });
});

let stack: TestStack;
let tenantCounter = 700;
let tenantId = testTenantId(tenantCounter);
let userA = createTestUser({ id: 7001, roles: ["User"], tenantId });
let userB = createTestUser({ id: 7002, roles: ["User"], tenantId });

beforeAll(async () => {
  stack = await setupTestStack({ features: [ads.feature, eraseFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  tenantCounter += 1;
  tenantId = testTenantId(tenantCounter);
  userA = createTestUser({ id: tenantCounter * 10 + 1, roles: ["User"], tenantId });
  userB = createTestUser({ id: tenantCounter * 10 + 2, roles: ["User"], tenantId });
  await stack.http.writeOk(AdRewardHandlers.startClaim, { placement: "single" }, userA);
  await stack.http.writeOk(AdRewardHandlers.startClaim, { placement: "single" }, userB);
});

const claimTable = () =>
  entityTableFromRegistry(stack.registry, CLAIM_ENTITY_NAME, adRewardClaimEntity);

const hookCtx = (userId: string): UserDataHookCtx => ({
  db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId,
  userId,
});

const claimUserIds = async () =>
  (await selectMany<{ userId: string }>(stack.db, claimTable(), { tenantId })).map(
    (row) => row.userId,
  );

describe("ad-reward-claim user data hooks", () => {
  test("export returns only the requesting user's claims, null when there are none", async () => {
    const exported = await adRewardClaimExportHook(hookCtx(userA.id));
    expect(exported?.entity).toBe(CLAIM_ENTITY_NAME);
    expect(exported?.rows).toHaveLength(1);
    expect(exported?.rows[0]).toMatchObject({ userId: userA.id });
    expect(
      await adRewardClaimExportHook(hookCtx("99999999-9999-4999-8999-000000000000")),
    ).toBeNull();
  });

  test("anonymize forgets the user's claims and leaves other users' claims", async () => {
    await adRewardClaimDeleteHook(hookCtx(userA.id), "anonymize");
    expect(await claimUserIds()).toEqual([userB.id]);
  });

  test("forgetAdClaims from an app's own handler forgets only that user's claims", async () => {
    await stack.http.writeOk("account-erasure:write:erase-ads", {}, userA);

    expect(await claimUserIds()).toEqual([userB.id]);
  });

  test("delete forgets the user's claims", async () => {
    await adRewardClaimDeleteHook(hookCtx(userB.id), "delete");
    expect(await claimUserIds()).toEqual([userA.id]);
    expect(await adRewardClaimExportHook(hookCtx(userB.id))).toBeNull();
  });
});
