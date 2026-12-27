import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  drainEventConsumers,
  setupTestStack,
  type TestStack,
} from "@cosmicdrift/kumiko-testing/stack";
import { type GrantedEventPayload, grantedEventSchema } from "../claim-grant.ts";
import { AdRewardHandlers, AdRewardQueries, GRANTED_EVENT_QN } from "../constants.ts";
import { createAdReward } from "../feature.ts";
import { createAdmobTestSigner } from "../testing.ts";

const signer = createAdmobTestSigner();
const granted: GrantedEventPayload[] = [];

const AD_UNIT = "ca-app-pub-3940256099942544/5224354917";
const book = async () => undefined;

const ads = createAdReward({
  placements: {
    single: {
      limit: { max: 1, per: "day" },
      cooldownSeconds: 0,
      adUnitIds: { ios: null, android: AD_UNIT },
    },
  },
  rewards: { single: book },
  fetchVerifierKeys: signer.fetchVerifierKeys,
});

const rewardConsumer = defineFeature("ad-reward-test-consumer", (r) => {
  r.requires({ features: ["ad-reward"] });
  r.multiStreamProjection({
    name: "collect-granted",
    apply: {
      [GRANTED_EVENT_QN]: async (event) => {
        granted.push(grantedEventSchema.parse(event.payload));
      },
    },
  });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({ features: [ads.feature, rewardConsumer] });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("confirm-claim access", () => {
  test("a SystemAdmin cannot confirm a claim through the write API", async () => {
    const player = createTestUser({ roles: ["User"], tenantId: testTenantId(201) });
    const admin = createTestUser({ roles: ["SystemAdmin"], tenantId: testTenantId(201) });
    const claim = await stack.http.writeOk<{ claimId: string }>(
      AdRewardHandlers.startClaim,
      { placement: "single" },
      player,
    );

    const refused = await stack.http.writeErr(
      AdRewardHandlers.confirmClaim,
      {
        claimId: claim.claimId,
        userId: player.id,
        transactionId: "tx-forged",
        adUnit: "5224354917",
      },
      admin,
    );

    expect(refused.httpStatus).toBe(404);
    const read = await stack.http.queryOk<{ claim: { status: string } | null }>(
      AdRewardQueries.claim,
      { claimId: claim.claimId },
      player,
    );
    expect(read.claim?.status).toBe("open");
    await drainEventConsumers(stack, ["ad-reward-test-consumer:projection:collect-granted"]);
    expect(granted.filter((entry) => entry.claimId === claim.claimId)).toHaveLength(0);
  });
});
