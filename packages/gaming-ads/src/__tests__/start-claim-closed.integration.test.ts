import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { AdRewardHandlers, AdRewardQueries } from "../constants.ts";
import { createAdReward } from "../feature.ts";
import { createAdmobTestSigner } from "../testing.ts";

const signer = createAdmobTestSigner();
let isOpen = true;

const AD_UNIT = "ca-app-pub-3940256099942544/5224354917";
const book = async () => undefined;

const ads = createAdReward({
  placements: {
    daily: {
      limit: { max: 5, per: "day" },
      cooldownSeconds: 0,
      adUnitIds: { ios: null, android: AD_UNIT },
    },
  },
  rewards: { daily: book },
  fetchVerifierKeys: signer.fetchVerifierKeys,
  isOpen: async () => isOpen,
});

let stack: TestStack;
const player = createTestUser({ roles: ["User"], tenantId: testTenantId(311) });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [ads.feature],
  });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("the off switch", () => {
  test("refuses new claims and still confirms the ones started before", async () => {
    const started = await stack.http.writeOk<{ claimId: string; customData: string }>(
      AdRewardHandlers.startClaim,
      { placement: "daily" },
      player,
    );
    isOpen = false;

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "daily" },
      player,
    );
    expect(refused.httpStatus).toBe(409);
    expect(refused.details).toMatchObject({ reason: "closed" });
    const allowance = await stack.http.queryOk<{ placements: Record<string, unknown> }>(
      AdRewardQueries.allowance,
      {},
      player,
    );
    expect(allowance.placements["daily"]).toEqual({ left: 0, confirmed: 0, open: 1 });

    const url = signer.signedCallbackUrl({
      ad_network: "5450213213286189855",
      ad_unit: "5224354917",
      custom_data: started.customData,
      reward_amount: "1",
      reward_item: "reward",
      timestamp: "1780000000000",
      transaction_id: "tx-closed",
      user_id: player.id,
    });
    expect((await stack.app.request(url)).status).toBe(200);
    const read = await stack.http.queryOk<{ claim: { status: string } | null }>(
      AdRewardQueries.claim,
      { claimId: started.claimId },
      player,
    );
    expect(read.claim?.status).toBe("confirmed");
  });
});
