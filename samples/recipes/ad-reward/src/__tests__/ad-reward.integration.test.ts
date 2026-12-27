import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { AdRewardHandlers, AdRewardQueries } from "@cosmicdrift/kumiko-gaming-ads";
import { createAdmobTestSigner } from "@cosmicdrift/kumiko-gaming-ads/testing";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { adReward, coinShopFeature, placements, rewards, subscriberIds } from "../feature.ts";

const signer = createAdmobTestSigner();
const ads = adReward({ fetchVerifierKeys: signer.fetchVerifierKeys });

type StartedClaim = { claimId: string; status: string; customData: string };

let stack: TestStack;
let tenantCounter = 200;
let player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [ads.feature, rewards.feature, coinShopFeature],
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  tenantCounter += 1;
  player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });
  subscriberIds.clear();
});

function startClaim(placement: keyof typeof placements) {
  return stack.http.writeOk<StartedClaim>(AdRewardHandlers.startClaim, { placement }, player);
}

// What the AdMob SDK reports after the video: the ad unit, the user id and the custom data the
// app set before showing the ad.
function callbackUrlFor(claim: StartedClaim, transactionId: string) {
  return signer.signedCallbackUrl({
    ad_network: "5450213213286189855",
    ad_unit: placements["extra-coins"].adUnitIds.android?.split("/")[1] ?? "",
    custom_data: claim.customData,
    reward_amount: "1",
    timestamp: "1780000000000",
    transaction_id: transactionId,
    user_id: player.id,
  });
}

async function collect() {
  const answer = await stack.http.writeOk<{
    collected: { source: string; content: { coins: number; chests: number } }[];
  }>("coin-shop:write:collect-rewards", {}, player);
  return answer.collected;
}

describe("rewarded ad flow", () => {
  test("a free player gets the coins only after Google confirmed the video", async () => {
    const claim = await startClaim("extra-coins");
    expect(claim.status).toBe("open");
    expect(await collect()).toEqual([]);

    const res = await stack.app.request(callbackUrlFor(claim, "tx-free-1"));

    expect(res.status).toBe(200);
    const confirmed = await stack.http.queryOk<{ claim: { status: string } }>(
      AdRewardQueries.claim,
      { claimId: claim.claimId },
      player,
    );
    expect(confirmed.claim.status).toBe("confirmed");
    expect(await collect()).toMatchObject([{ content: { coins: 50 } }]);
  });

  test("a callback with a bad signature credits nothing", async () => {
    const claim = await startClaim("extra-coins");

    const res = await stack.app.request(
      callbackUrlFor(claim, "tx-forged-1").replace("tx-forged-1", "tx-forged-2"),
    );

    expect(res.status).toBe(403);
    expect(await collect()).toEqual([]);
  });

  test("a subscriber is credited without a video and still hits the daily limit", async () => {
    subscriberIds.add(player.id);

    const claim = await startClaim("daily-bonus");

    expect(claim.status).toBe("confirmed");
    expect(await collect()).toMatchObject([{ content: { coins: 200 } }]);
    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "daily-bonus" },
      player,
    );
    expect(refused.details).toMatchObject({ reason: "limit_reached" });
  });

  test("the chest is booked with the confirmation and collected once", async () => {
    const claim = await startClaim("bonus-chest");
    const url = callbackUrlFor(claim, "tx-chest-1");
    await stack.app.request(url);
    await stack.app.request(url);

    expect(await collect()).toMatchObject([{ source: claim.claimId, content: { chests: 1 } }]);
    expect(await collect()).toEqual([]);
  });
});
