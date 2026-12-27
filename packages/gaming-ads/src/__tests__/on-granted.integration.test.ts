import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import {
  drainEventConsumers,
  setupTestStack,
  type TestStack,
} from "@cosmicdrift/kumiko-testing/stack";
import { AdRewardHandlers, AdRewardQueries } from "../constants.ts";
import {
  AD_UNIT,
  ads,
  BookingModes,
  booking,
  granted,
  hookClaims,
  rewardApp,
  rewards,
  signer,
} from "./booking-app.ts";

let stack: TestStack;
let tenantCounter = 300;
let player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [ads.feature, rewardApp],
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await stack.redis.flushNamespace();
  tenantCounter += 1;
  player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });
  booking.mode = BookingModes.ok;
  booking.skipsVideo = false;
  hookClaims.length = 0;
  // Events an earlier test left undelivered must not be counted by the next one.
  await drainGranted();
  granted.length = 0;
});

type StartedClaim = { claimId: string; status: string; customData: string };

function startClaim() {
  return stack.http.writeOk<StartedClaim>(
    AdRewardHandlers.startClaim,
    { placement: "single" },
    player,
  );
}

function callbackUrl(claim: StartedClaim) {
  return signer.signedCallbackUrl({
    ad_unit: AD_UNIT.split("/")[1] ?? "",
    custom_data: claim.customData,
    transaction_id: `tx-${claim.claimId}`,
    user_id: player.id,
  });
}

async function claimStatus(claimId: string) {
  const read = await stack.http.queryOk<{ claim: { status: string } | null }>(
    AdRewardQueries.claim,
    { claimId },
    player,
  );
  return read.claim?.status;
}

async function rewardCount(): Promise<number> {
  const tenantId = player.tenantId;
  const page = await rewards.list(
    {},
    createSystemUser(tenantId),
    createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  );
  return page.rows.length;
}

function drainGranted() {
  return drainEventConsumers(stack, ["ad-reward-test-app:projection:collect-granted"]);
}

async function grantedCount(): Promise<number> {
  await drainGranted();
  return granted.length;
}

describe("reward after a video", () => {
  test("books the reward with the claim, once even when the callback repeats", async () => {
    const claim = await startClaim();
    expect(hookClaims).toHaveLength(0);
    const url = callbackUrl(claim);

    expect((await stack.app.request(url)).status).toBe(200);
    expect((await stack.app.request(url)).status).toBe(200);

    expect(hookClaims).toEqual([
      { placement: "single", userId: player.id, claimId: claim.claimId, source: "ssv" },
    ]);
    expect(await claimStatus(claim.claimId)).toBe("confirmed");
    expect(await rewardCount()).toBe(1);
    expect(await grantedCount()).toBe(1);
  });

  test.each([BookingModes.fails, BookingModes.throws])(
    "grants nothing when the booking %s, and the retried callback succeeds",
    async (mode) => {
      const claim = await startClaim();
      const url = callbackUrl(claim);
      booking.mode = mode;

      expect((await stack.app.request(url)).status).toBe(500);

      expect(await claimStatus(claim.claimId)).toBe("open");
      expect(await rewardCount()).toBe(0);
      expect(await grantedCount()).toBe(0);

      booking.mode = BookingModes.ok;
      expect((await stack.app.request(url)).status).toBe(200);
      expect(await claimStatus(claim.claimId)).toBe("confirmed");
      expect(await rewardCount()).toBe(1);
    },
  );
});

describe("reward without a video", () => {
  test("books the reward with the claim", async () => {
    booking.skipsVideo = true;

    const claim = await startClaim();

    expect(hookClaims).toEqual([
      { placement: "single", userId: player.id, claimId: claim.claimId, source: "skipped-video" },
    ]);
    expect(await rewardCount()).toBe(1);
  });

  test("leaves no claim behind when the booking fails", async () => {
    booking.skipsVideo = true;
    booking.mode = BookingModes.fails;

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "single" },
      player,
    );

    expect(refused.httpStatus).toBe(409);
    expect(await rewardCount()).toBe(0);
    expect(await grantedCount()).toBe(0);
    booking.mode = BookingModes.ok;
    // The placement allows one claim per day, so this only passes if the refused one was not stored.
    await startClaim();
  });
});
