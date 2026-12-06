import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  AdRewardHandlers,
  AdRewardQueries,
  createAdRewardCallbackRoute,
  createAdRewardFeature,
} from "@cosmicdrift/kumiko-bundled-features/ad-reward";
import { createAdmobTestSigner } from "@cosmicdrift/kumiko-bundled-features/ad-reward/testing";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  adRewardOptions,
  coinShopFeature,
  coinsByUser,
  OWN_AD_UNIT_ID,
  subscriberIds,
} from "../feature";

const signer = createAdmobTestSigner();
const options = adRewardOptions({ fetchVerifierKeys: signer.fetchVerifierKeys });

type StartedClaim = { claimId: string; status: string; customData: string };

let stack: TestStack;
let tenantCounter = 200;
let player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createAdRewardFeature(options), coinShopFeature],
    extraRoutes: [createAdRewardCallbackRoute(options)],
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  tenantCounter += 1;
  player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });
  subscriberIds.clear();
  coinsByUser.clear();
});

function startClaim(placement: string) {
  return stack.http.writeOk<StartedClaim>(AdRewardHandlers.startClaim, { placement }, player);
}

// What the AdMob SDK reports after the video: the ad unit, the user id and the custom data the
// app set before showing the ad.
function callbackUrlFor(claim: StartedClaim, transactionId: string) {
  return signer.signedCallbackUrl({
    ad_network: "5450213213286189855",
    ad_unit: OWN_AD_UNIT_ID.split("/")[1] ?? "",
    custom_data: claim.customData,
    reward_amount: "1",
    timestamp: "1780000000000",
    transaction_id: transactionId,
    user_id: player.id,
  });
}

async function coinsOf(userId: string): Promise<number> {
  await waitFor(async () => {
    await stack.eventDispatcher?.runOnce();
  });
  return coinsByUser.get(userId) ?? 0;
}

describe("rewarded ad flow", () => {
  test("a free player gets the coins only after Google confirmed the video", async () => {
    const claim = await startClaim("extra-coins");
    expect(claim.status).toBe("open");
    expect(await coinsOf(player.id)).toBe(0);

    const res = await stack.app.request(callbackUrlFor(claim, "tx-free-1"));

    expect(res.status).toBe(200);
    const confirmed = await stack.http.queryOk<{ claim: { status: string } }>(
      AdRewardQueries.claim,
      { claimId: claim.claimId },
      player,
    );
    expect(confirmed.claim.status).toBe("confirmed");
    expect(await coinsOf(player.id)).toBe(50);
  });

  test("a callback with a bad signature credits nothing", async () => {
    const claim = await startClaim("extra-coins");

    const res = await stack.app.request(
      callbackUrlFor(claim, "tx-forged-1").replace("tx-forged-1", "tx-forged-2"),
    );

    expect(res.status).toBe(403);
    expect(await coinsOf(player.id)).toBe(0);
  });

  test("a subscriber is credited without a video and still hits the daily limit", async () => {
    subscriberIds.add(player.id);

    const claim = await startClaim("daily-bonus");

    expect(claim.status).toBe("confirmed");
    expect(await coinsOf(player.id)).toBe(200);
    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "daily-bonus" },
      player,
    );
    expect(refused.details).toMatchObject({ reason: "limit_reached" });
  });
});
