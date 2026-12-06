import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  drainEventConsumers,
  setupTestStack,
  type TestStack,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createAdRewardCallbackRoute } from "../callback-route.ts";
import { type GrantedEventPayload, grantedEventSchema } from "../claim-grant.ts";
import { AdRewardHandlers, AdRewardQueries, GRANTED_EVENT_QN } from "../constants.ts";
import { createAdRewardFeature } from "../feature.ts";
import type { AdRewardOptions } from "../options.ts";
import { createAdmobTestSigner } from "../testing.ts";

const OWN_AD_UNIT = "ca-app-pub-3940256099942544/5224354917";
const TRANSACTION_PREFIX = "tx";

const signer = createAdmobTestSigner();
const foreignSigner = createAdmobTestSigner();
const skippingUserIds = new Set<string>();
const granted: GrantedEventPayload[] = [];

const options: AdRewardOptions = {
  placements: {
    "double-reward": { limit: { max: 2, per: "day" }, cooldownSeconds: 0 },
    cooled: { limit: { max: 5, per: "day" }, cooldownSeconds: 60 },
    single: { limit: { max: 1, per: "day" }, cooldownSeconds: 0 },
    weekly: { limit: { max: 1, per: "week" }, cooldownSeconds: 0 },
    "weekly-two": { limit: { max: 2, per: "week" }, cooldownSeconds: 0 },
  },
  adUnitIds: [OWN_AD_UNIT],
  fetchVerifierKeys: signer.fetchVerifierKeys,
  skipsVideo: async (_ctx, userId) => skippingUserIds.has(userId),
};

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

// Wednesday noon UTC: a day and a week boundary are far away in both directions.
const START_TIME = "2026-06-03T12:00:00Z";

let stack: TestStack;
let tenantCounter = 100;
let player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });
let transactionCounter = 0;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createAdRewardFeature(options), rewardConsumer],
    extraRoutes: [createAdRewardCallbackRoute(options)],
    now: START_TIME,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  tenantCounter += 1;
  player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });
  stack.clock?.set(Temporal.Instant.from(START_TIME));
  skippingUserIds.clear();
  granted.length = 0;
});

type StartedClaim = { claimId: string; status: string; customData: string };
type ClaimResult = {
  claim: {
    claimId: string;
    status: string;
    source: string | null;
    rejectionReason: string | null;
  } | null;
};

function startClaim(placement: string, user = player) {
  return stack.http.writeOk<StartedClaim>(AdRewardHandlers.startClaim, { placement }, user);
}

function readClaim(claimId: string, user = player) {
  return stack.http.queryOk<ClaimResult>(AdRewardQueries.claim, { claimId }, user);
}

function nextTransactionId(): string {
  transactionCounter += 1;
  return `${TRANSACTION_PREFIX}-${transactionCounter}`;
}

function callbackParams(claim: StartedClaim, overrides: Record<string, string> = {}) {
  return {
    ad_network: "5450213213286189855",
    ad_unit: OWN_AD_UNIT.split("/")[1] ?? "",
    custom_data: claim.customData,
    reward_amount: "1",
    reward_item: "reward",
    timestamp: "1780000000000",
    transaction_id: nextTransactionId(),
    user_id: player.id,
    ...overrides,
  };
}

async function sendCallback(url: string): Promise<number> {
  const res = await stack.app.request(url);
  return res.status;
}

async function grantedFor(claimId: string): Promise<GrantedEventPayload[]> {
  await drainEventConsumers(stack, ["ad-reward-test-consumer:projection:collect-granted"]);
  return granted.filter((entry) => entry.claimId === claimId);
}

describe("claim flow", () => {
  test("a signed callback confirms the open claim and emits granted once", async () => {
    const claim = await startClaim("double-reward");
    expect(claim.status).toBe("open");
    expect((await readClaim(claim.claimId)).claim?.status).toBe("open");

    const status = await sendCallback(signer.signedCallbackUrl(callbackParams(claim)));

    expect(status).toBe(200);
    expect((await readClaim(claim.claimId)).claim).toMatchObject({
      status: "confirmed",
      source: "ssv",
    });
    expect(await grantedFor(claim.claimId)).toEqual([
      { placement: "double-reward", userId: player.id, claimId: claim.claimId, source: "ssv" },
    ]);
  });

  test("a repeated callback confirms nothing a second time", async () => {
    const claim = await startClaim("double-reward");
    const url = signer.signedCallbackUrl(callbackParams(claim));

    expect(await sendCallback(url)).toBe(200);
    expect(await sendCallback(url)).toBe(200);

    expect(await grantedFor(claim.claimId)).toHaveLength(1);
  });

  test("the same transaction replayed for a second claim confirms only the first", async () => {
    const first = await startClaim("double-reward");
    const second = await startClaim("double-reward");
    const transactionId = nextTransactionId();

    await sendCallback(
      signer.signedCallbackUrl(callbackParams(first, { transaction_id: transactionId })),
    );
    const status = await sendCallback(
      signer.signedCallbackUrl(callbackParams(second, { transaction_id: transactionId })),
    );

    expect(status).toBe(200);
    expect((await readClaim(first.claimId)).claim?.status).toBe("confirmed");
    expect((await readClaim(second.claimId)).claim?.status).toBe("open");
  });

  test("a forged callback gives nothing", async () => {
    const claim = await startClaim("double-reward");
    const signed = signer.signedCallbackUrl(callbackParams(claim));

    const tampered = signed.replace("reward_amount=1", "reward_amount=99");
    const foreign = foreignSigner.signedCallbackUrl(callbackParams(claim));
    const unsigned = `http://localhost/ssv/admob?${new URLSearchParams(callbackParams(claim)).toString()}`;

    expect(await sendCallback(tampered)).toBe(403);
    expect(await sendCallback(foreign)).toBe(403);
    expect(await sendCallback(unsigned)).toBe(403);
    expect((await readClaim(claim.claimId)).claim?.status).toBe("open");
    expect(await grantedFor(claim.claimId)).toEqual([]);
  });

  test("a callback whose encoded & is turned into a separator after signing gives nothing", async () => {
    const claim = await startClaim("double-reward");
    const ownUnit = OWN_AD_UNIT.split("/")[1] ?? "";
    // A foreign publisher's valid callback: its user_id carries our ad unit and the claim.
    const smuggled = `${player.id}&ad_unit=${ownUnit}&custom_data=${claim.customData}&transaction_id=x1`;
    // user_id comes before ad_unit, so a reader of the raw URL meets our ad unit first.
    const signed = signer.signedCallbackUrl({
      ad_network: "5450213213286189855",
      user_id: smuggled,
      ad_unit: "999999",
      custom_data: claim.customData,
      transaction_id: nextTransactionId(),
    });

    // The signature covers the decoded text, so turning %26 into & keeps it valid.
    const status = await sendCallback(signed.replaceAll("%26", "&").replaceAll("%3D", "="));

    expect(status).toBe(403);
    expect((await readClaim(claim.claimId)).claim?.status).toBe("open");
    expect(await grantedFor(claim.claimId)).toEqual([]);
  });

  test("a signed callback with a repeated parameter gives nothing", async () => {
    const claim = await startClaim("double-reward");
    const doubled = `${claim.customData}&custom_data=${claim.customData}`;

    const status = await sendCallback(
      signer.signedCallbackUrl(callbackParams(claim, { custom_data: doubled })),
    );

    expect(status).toBe(403);
    expect((await readClaim(claim.claimId)).claim?.status).toBe("open");
  });

  test("a validly signed callback for a foreign ad unit gives nothing", async () => {
    const claim = await startClaim("double-reward");

    const status = await sendCallback(
      signer.signedCallbackUrl(callbackParams(claim, { ad_unit: "999999" })),
    );

    expect(status).toBe(403);
    expect((await readClaim(claim.claimId)).claim?.status).toBe("open");
  });

  test("a callback naming another user does not confirm the claim", async () => {
    const claim = await startClaim("double-reward");

    const status = await sendCallback(
      signer.signedCallbackUrl(callbackParams(claim, { user_id: "someone-else" })),
    );

    expect(status).toBe(200);
    expect((await readClaim(claim.claimId)).claim?.status).toBe("open");
  });

  test("the console test ping without user and custom data is accepted", async () => {
    const url = signer.signedCallbackUrl({
      ad_network: "5450213213286189855",
      ad_unit: "123",
      timestamp: "1780000000000",
      transaction_id: nextTransactionId(),
    });

    expect(await sendCallback(url)).toBe(200);
  });

  test("a claim answers only its owner", async () => {
    const claim = await startClaim("double-reward");
    const other = createTestUser({ id: 77, roles: ["User"], tenantId: player.tenantId });

    expect((await readClaim(claim.claimId, other)).claim).toBeNull();
  });

  test("an open claim past its time to live is rejected and its callback confirms nothing", async () => {
    const claim = await startClaim("single");
    stack.clock?.advance({ minutes: 16 });

    expect((await readClaim(claim.claimId)).claim).toMatchObject({
      status: "rejected",
      rejectionReason: "expired",
    });
    const status = await sendCallback(signer.signedCallbackUrl(callbackParams(claim)));

    expect(status).toBe(200);
    expect((await readClaim(claim.claimId)).claim?.status).toBe("rejected");
    expect(await grantedFor(claim.claimId)).toEqual([]);
    // the expired claim no longer holds the slot of the day
    await startClaim("single");
  });
});

describe("limit and cooldown", () => {
  test("the limit of a day is refused with the time until the next day", async () => {
    await startClaim("double-reward");
    await startClaim("double-reward");

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "double-reward" },
      player,
    );

    expect(refused.details).toMatchObject({ reason: "limit_reached" });
    stack.clock?.advance({ hours: 13 });
    await startClaim("double-reward");
  });

  test("the weekly limit holds until Monday", async () => {
    await startClaim("weekly");

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "weekly" },
      player,
    );
    expect(refused.details).toMatchObject({ reason: "limit_reached" });

    stack.clock?.advance({ hours: 24 * 4 + 13 });
    await startClaim("weekly");
  });

  test("many expired open claims do not push a confirmed claim out of the limit", async () => {
    const confirmedClaim = await startClaim("weekly-two");
    await sendCallback(signer.signedCallbackUrl(callbackParams(confirmedClaim)));

    // More abandoned claims than the history page holds; each one expires before the next starts.
    for (let i = 0; i < 205; i += 1) {
      stack.clock?.advance({ minutes: 16 });
      await startClaim("weekly-two");
    }
    stack.clock?.advance({ minutes: 16 });
    const second = await startClaim("weekly-two");
    await sendCallback(signer.signedCallbackUrl(callbackParams(second)));

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "weekly-two" },
      player,
    );
    expect(refused.details).toMatchObject({ reason: "limit_reached" });
  });

  test("the cooldown refuses an early second claim and lets a later one through", async () => {
    await startClaim("cooled");

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "cooled" },
      player,
    );
    expect(refused.details).toMatchObject({ reason: "cooldown" });

    stack.clock?.advance({ seconds: 61 });
    await startClaim("cooled");
  });

  test("two parallel claims on a placement with one slot do not both pass", async () => {
    const attempts = await Promise.all([
      stack.http.writeOk(AdRewardHandlers.startClaim, { placement: "single" }, player).then(
        () => "started",
        () => "refused",
      ),
      stack.http.writeOk(AdRewardHandlers.startClaim, { placement: "single" }, player).then(
        () => "started",
        () => "refused",
      ),
    ]);

    expect(attempts.filter((attempt) => attempt === "started")).toHaveLength(1);
  });

  test("limits are counted per user", async () => {
    const other = createTestUser({ id: 78, roles: ["User"], tenantId: player.tenantId });
    await startClaim("single");

    await startClaim("single", other);
  });

  test("an undeclared placement is refused", async () => {
    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "made-up" },
      player,
    );

    expect(refused.httpStatus).toBe(422);
  });
});

describe("no video needed", () => {
  test("the claim is confirmed at once, emits granted and still counts against the limit", async () => {
    skippingUserIds.add(player.id);

    const claim = await startClaim("single");

    expect(claim.status).toBe("confirmed");
    expect((await readClaim(claim.claimId)).claim).toMatchObject({
      status: "confirmed",
      source: "skipped-video",
    });
    expect(await grantedFor(claim.claimId)).toEqual([
      {
        placement: "single",
        userId: player.id,
        claimId: claim.claimId,
        source: "skipped-video",
      },
    ]);
    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "single" },
      player,
    );
    expect(refused.details).toMatchObject({ reason: "limit_reached" });
  });
});
