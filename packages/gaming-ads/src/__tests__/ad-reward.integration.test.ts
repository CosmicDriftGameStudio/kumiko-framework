import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
} from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { type Logger, setProcessLogger } from "@cosmicdrift/kumiko-framework/logging";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import {
  drainEventConsumers,
  setupTestStack,
  type TestStack,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type GrantedEventPayload, grantedEventSchema } from "../claim-grant.ts";
import {
  AdRewardHandlers,
  AdRewardQueries,
  CLAIM_ENTITY_NAME,
  CLAIM_HISTORY_LIMIT,
  ClaimSources,
  ClaimStatuses,
  GRANTED_EVENT_QN,
  RejectionReasons,
} from "../constants.ts";
import { defineAdPlacements } from "../contract.ts";
import { adRewardClaimEntity, adRewardClaimExecutor } from "../entity.ts";
import { createAdReward } from "../feature.ts";
import { createAdmobTestSigner } from "../testing.ts";

const OWN_AD_UNIT = "ca-app-pub-3940256099942544/5224354917";
const TRANSACTION_PREFIX = "tx";

const signer = createAdmobTestSigner();
const foreignSigner = createAdmobTestSigner();
const skippingUserIds = new Set<string>();
const granted: GrantedEventPayload[] = [];
const skipsVideoSubjects: (string | undefined)[] = [];

const OTHER_AD_UNIT = "ca-app-pub-3940256099942544/1033173712";

function placement(max: number, per: "day" | "week" | "subject", cooldownSeconds = 0) {
  return {
    limit: { max, per },
    cooldownSeconds,
    adUnitIds: { ios: null, android: OWN_AD_UNIT },
  };
}

const placements = defineAdPlacements({
  "double-reward": placement(2, "day"),
  cooled: placement(5, "day", 60),
  single: placement(1, "day"),
  weekly: placement(1, "week"),
  "weekly-two": placement(2, "week"),
  season: placement(1, "subject"),
  other: { ...placement(1, "day"), adUnitIds: { ios: null, android: OTHER_AD_UNIT } },
});

const book = async () => undefined;
const failingRewardUserIds = new Set<string>();

const ads = createAdReward({
  placements,
  rewards: {
    "double-reward": book,
    cooled: book,
    single: async (_ctx, claim) => {
      if (failingRewardUserIds.has(claim.userId)) throw new Error("booking failed");
      return undefined;
    },
    weekly: book,
    "weekly-two": book,
    season: book,
    other: book,
  },
  acceptsSubject: { season: async () => true },
  fetchVerifierKeys: signer.fetchVerifierKeys,
  skipsVideo: async (_ctx, userId, _placement, subject) => {
    skipsVideoSubjects.push(subject);
    return skippingUserIds.has(userId);
  },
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

// Wednesday noon UTC: a day and a week boundary are far away in both directions.
const START_TIME = "2026-06-03T12:00:00Z";

let stack: TestStack;
let tenantCounter = 100;
let player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });
let transactionCounter = 0;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [ads.feature, rewardConsumer],
    now: START_TIME,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  // The rate-limit bucket is per user and minute and survives across tests of this file.
  await stack.redis.flushNamespace();
  tenantCounter += 1;
  player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });
  stack.clock?.set(Temporal.Instant.from(START_TIME));
  skippingUserIds.clear();
  failingRewardUserIds.clear();
  granted.length = 0;
  skipsVideoSubjects.length = 0;
});

type StartedClaim = { claimId: string; status: string; customData: string; expiresInMs: number };
type ClaimResult = {
  claim: {
    claimId: string;
    subject: string | null;
    status: string;
    source: string | null;
    rejectionReason: string | null;
  } | null;
};

function startClaim(placement: string, user = player, subject?: string) {
  return stack.http.writeOk<StartedClaim>(
    AdRewardHandlers.startClaim,
    subject === undefined ? { placement } : { placement, subject },
    user,
  );
}

function readClaim(claimId: string, user = player) {
  return stack.http.queryOk<ClaimResult>(AdRewardQueries.claim, { claimId }, user);
}

async function watchVideo(placement: string) {
  const claim = await startClaim(placement);
  await sendCallback(signer.signedCallbackUrl(callbackParams(claim)));
  return claim;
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
    const transactionId = nextTransactionId();
    await sendCallback(
      signer.signedCallbackUrl(callbackParams(first, { transaction_id: transactionId })),
    );
    const second = await startClaim("double-reward");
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
    const unsigned = `http://localhost/api/ssv/admob?${new URLSearchParams(callbackParams(claim)).toString()}`;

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

  test("custom_data naming another tenant cannot touch the claim", async () => {
    const claim = await startClaim("double-reward");
    const customData = `${testTenantId(999)}:${claim.claimId}`;

    const status = await sendCallback(
      signer.signedCallbackUrl(callbackParams(claim, { custom_data: customData })),
    );

    expect(status).toBe(200);
    expect((await readClaim(claim.claimId)).claim?.status).toBe("open");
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

describe("callback rate limit", () => {
  test("a burst of signed callbacks from one IP is not throttled", async () => {
    const ping = signer.signedCallbackUrl({ ad_unit: OWN_AD_UNIT.split("/")[1] ?? "" });
    const statuses = new Set<number>();
    for (let i = 0; i < 120; i += 1) statuses.add(await sendCallback(ping));

    expect([...statuses]).toEqual([200]);
  });
});

describe("limit and cooldown", () => {
  test("an abandoned open claim is stored as rejected once the player starts again", async () => {
    const abandoned = await startClaim("single");
    stack.clock?.advance({ minutes: 16 });
    await startClaim("single");

    const tenantDb = createTenantDb({
      db: stack.db,
      tenantId: player.tenantId,
      mode: "system",
      reason: "test inspects the stored status of an abandoned claim",
    });
    const stored = await adRewardClaimExecutor.detail({ id: abandoned.claimId }, player, tenantDb);
    expect(stored).toMatchObject({ status: "rejected", rejectionReason: "expired" });
  });

  test("the limit of a day is refused with the time until the next day", async () => {
    await watchVideo("double-reward");
    await watchVideo("double-reward");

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
    await watchVideo("weekly");

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "weekly" },
      player,
    );
    expect(refused.details).toMatchObject({ reason: "limit_reached" });

    stack.clock?.advance({ hours: 24 * 4 + 13 });
    await startClaim("weekly");
  });

  test("expired open claims do not count, the confirmed claim still does", async () => {
    const confirmedClaim = await startClaim("weekly-two");
    await sendCallback(signer.signedCallbackUrl(callbackParams(confirmedClaim)));

    for (let i = 0; i < 3; i += 1) {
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

  test("more expired claims than the history page holds do not push confirmed claims out of the count", async () => {
    const tenantId = player.tenantId;
    const executor = createEventStoreExecutor(
      entityTableFromRegistry(stack.registry, CLAIM_ENTITY_NAME, adRewardClaimEntity),
      adRewardClaimEntity,
      { entityName: CLAIM_ENTITY_NAME },
    );
    const systemUser = createSystemUser(tenantId);
    const tenantDb = createTenantDb({ db: stack.db, tenantId, mode: "tenant" });
    const now = Temporal.Instant.from(START_TIME);
    const confirmedAt = (minutes: number) => now.subtract({ hours: 24 }).add({ minutes });
    const claimBase = (startedAt: Temporal.Instant) => ({
      userId: player.id,
      placement: "weekly-two",
      startedAt,
      resolvedAt: startedAt,
    });
    const confirmedClaim = (startedAt: Temporal.Instant) => ({
      ...claimBase(startedAt),
      status: ClaimStatuses.confirmed,
      source: ClaimSources.ssv,
    });
    // Already rejected, so the start sweep has nothing to do; without a status filter the newer rows would still fill the page.
    const expiredClaim = (startedAt: Temporal.Instant) => ({
      ...claimBase(startedAt),
      status: ClaimStatuses.rejected,
      rejectionReason: RejectionReasons.expired,
    });
    // Older than the expired claims below, so a newest-first page of CLAIM_HISTORY_LIMIT would drop them.
    const confirmed = [confirmedClaim(confirmedAt(0)), confirmedClaim(confirmedAt(1))];
    const expired = Array.from({ length: CLAIM_HISTORY_LIMIT + 5 }, (_, i) =>
      expiredClaim(now.subtract({ hours: 1, minutes: i })),
    );
    const created = await executor.createMany([...confirmed, ...expired], systemUser, tenantDb);
    expect(created.isSuccess).toBe(true);

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "weekly-two" },
      player,
    );

    expect(refused.details).toMatchObject({ reason: "limit_reached" });
  });

  test("the cooldown refuses an early second claim and lets a later one through", async () => {
    await watchVideo("cooled");

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "cooled" },
      player,
    );
    expect(refused.details).toMatchObject({ reason: "cooldown" });

    stack.clock?.advance({ seconds: 61 });
    await startClaim("cooled");
  });

  test("two parallel starts on a placement with one slot get the same claim", async () => {
    const [first, second] = await Promise.all([startClaim("single"), startClaim("single")]);

    expect(second.claimId).toBe(first.claimId);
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

describe("limit per subject", () => {
  test("a second claim for the same subject is refused without a retry time, another subject passes", async () => {
    const first = await startClaim("season", player, "season-1");
    await sendCallback(signer.signedCallbackUrl(callbackParams(first)));

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "season", subject: "season-1" },
      player,
    );

    expect(refused.details).toMatchObject({ reason: "limit_reached" });
    expect(refused.details).not.toHaveProperty("retryAfterMs");
    await startClaim("season", player, "season-2");
    stack.clock?.advance({ hours: 24 * 30 });
    const stillRefused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "season", subject: "season-1" },
      player,
    );
    expect(stillRefused.details).toMatchObject({ reason: "limit_reached" });
  });

  test("a placement limited per subject needs a subject", async () => {
    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "season" },
      player,
    );

    expect(refused.httpStatus).toBe(422);
    expect(refused.message).toContain("subject");
  });

  test("a subject outside the allowed characters is refused", async () => {
    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "season", subject: "season 1" },
      player,
    );

    expect(refused.httpStatus).toBe(400);
  });

  test("the granted event and the claim carry the subject", async () => {
    const claim = await startClaim("season", player, "season-1");

    await sendCallback(signer.signedCallbackUrl(callbackParams(claim)));

    expect((await readClaim(claim.claimId)).claim?.subject).toBe("season-1");
    expect(await grantedFor(claim.claimId)).toEqual([
      {
        placement: "season",
        userId: player.id,
        claimId: claim.claimId,
        source: "ssv",
        subject: "season-1",
      },
    ]);
  });

  test("an expired open claim no longer holds its subject", async () => {
    const first = await startClaim("season", player, "season-1");
    stack.clock?.advance({ minutes: 16 });

    const second = await startClaim("season", player, "season-1");

    expect(second.claimId).not.toBe(first.claimId);
  });

  test("a placement without acceptsSubject refuses a subject and stores no claim", async () => {
    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "single", subject: "event-9" },
      player,
    );

    expect(refused.httpStatus).toBe(422);
    // The placement allows one claim per day, so this only passes if the refused one was not stored.
    await startClaim("single");
  });
});

describe("no video needed", () => {
  test("a skipped video for a subject emits granted with the subject and hands it to the hook", async () => {
    skippingUserIds.add(player.id);

    const claim = await startClaim("season", player, "season-1");

    expect(claim.status).toBe("confirmed");
    expect(await grantedFor(claim.claimId)).toEqual([
      {
        placement: "season",
        userId: player.id,
        claimId: claim.claimId,
        source: "skipped-video",
        subject: "season-1",
      },
    ]);
    expect(skipsVideoSubjects).toEqual(["season-1"]);
  });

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

function allowance(subjects?: Record<string, string>) {
  return stack.http.queryOk<{
    isOpen: boolean;
    placements: Record<
      string,
      { left: number; confirmed: number; open: number; retryAfterMs?: number }
    >;
  }>(AdRewardQueries.allowance, subjects === undefined ? {} : { subjects }, player);
}

describe("an interrupted video", () => {
  test("the open claim is handed out again with the time it has left", async () => {
    const first = await startClaim("single");
    stack.clock?.advance({ minutes: 5 });

    const again = await startClaim("single");

    expect(again).toMatchObject({
      claimId: first.claimId,
      status: "open",
      customData: first.customData,
      expiresInMs: 10 * 60_000,
    });
  });

  test("a player who started paying meanwhile gets that claim confirmed, not a second one", async () => {
    const first = await startClaim("single");
    skippingUserIds.add(player.id);

    const again = await startClaim("single");

    expect(again).toMatchObject({ claimId: first.claimId, status: "confirmed" });
    expect(await grantedFor(first.claimId)).toHaveLength(1);
  });

  test("an open claim about to expire is released and replaced, the limit counts it once", async () => {
    const first = await startClaim("single");
    stack.clock?.advance({ minutes: 13 });

    const renewed = await startClaim("single");

    expect(renewed.claimId).not.toBe(first.claimId);
    expect(renewed).toMatchObject({ status: "open", expiresInMs: 15 * 60_000 });
    expect((await readClaim(first.claimId)).claim).toMatchObject({
      status: "rejected",
      rejectionReason: "released",
    });
    await sendCallback(signer.signedCallbackUrl(callbackParams(renewed)));
    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "single" },
      player,
    );
    expect(refused.details).toMatchObject({ reason: "limit_reached" });
  });

  test("asking every second creates two claims within one time to live", async () => {
    const first = await startClaim("single");
    stack.clock?.advance({ seconds: 775 });
    const claimIds: string[] = [];
    for (let second = 775; second < 900; second += 1) {
      await stack.redis.flushNamespace();
      claimIds.push((await startClaim("single")).claimId);
      stack.clock?.advance({ seconds: 1 });
    }

    expect(new Set([first.claimId, ...claimIds]).size).toBe(2);
    expect(claimIds.indexOf(claimIds.at(-1) ?? "")).toBe(5);
  });

  test("a released claim frees its slot at once", async () => {
    const first = await startClaim("single");

    await stack.http.writeOk(AdRewardHandlers.releaseClaim, { claimId: first.claimId }, player);

    expect((await readClaim(first.claimId)).claim).toMatchObject({
      status: "rejected",
      rejectionReason: "released",
    });
    expect((await startClaim("single")).claimId).not.toBe(first.claimId);
  });

  test("another user cannot release the claim", async () => {
    const claim = await startClaim("single");
    const other = createTestUser({ id: 79, roles: ["User"], tenantId: player.tenantId });

    await stack.http.writeOk(AdRewardHandlers.releaseClaim, { claimId: claim.claimId }, other);

    expect((await readClaim(claim.claimId)).claim?.status).toBe("open");
  });
});

describe("allowance", () => {
  test("reports confirmed and open claims apart, only confirmed ones reduce what is left", async () => {
    await startClaim("double-reward");
    expect((await allowance()).placements["double-reward"]).toEqual({
      left: 2,
      confirmed: 0,
      open: 1,
    });

    await watchVideo("double-reward");
    await startClaim("double-reward");
    expect((await allowance()).placements["double-reward"]).toEqual({
      left: 1,
      confirmed: 1,
      open: 1,
    });

    await watchVideo("double-reward");
    expect((await allowance()).placements["double-reward"]).toEqual({
      left: 0,
      confirmed: 2,
      open: 0,
      retryAfterMs: 12 * 60 * 60_000,
    });
  });

  test("an open claim past its time to live is not reported", async () => {
    const claim = await startClaim("double-reward");
    stack.clock?.set(Temporal.Instant.from(START_TIME).add({ milliseconds: claim.expiresInMs }));

    expect((await allowance()).placements["double-reward"]).toEqual({
      left: 2,
      confirmed: 0,
      open: 0,
    });
  });

  test("shows the cooldown and lists a subject placement only when asked for its subject", async () => {
    await watchVideo("cooled");

    const before = await allowance();
    expect(before.placements["cooled"]).toEqual({
      left: 4,
      confirmed: 1,
      open: 0,
      retryAfterMs: 60_000,
    });
    expect(before.placements).not.toHaveProperty("season");
    await startClaim("season", player, "season-1");
    expect((await allowance({ season: "season-1" })).placements["season"]).toEqual({
      left: 1,
      confirmed: 0,
      open: 1,
    });
    expect((await allowance({ season: "season-2" })).placements["season"]).toEqual({
      left: 1,
      confirmed: 0,
      open: 0,
    });
  });
});

describe("a verified callback that credits nothing", () => {
  async function lossesOf(run: () => Promise<unknown>) {
    const logged: unknown[][] = [];
    const keep = (...line: unknown[]) => void logged.push(line);
    const logger: Logger = {
      info: keep,
      warn: keep,
      error: keep,
      debug: keep,
      child: () => logger,
    };
    setProcessLogger(logger);
    try {
      await run();
      return logged
        .filter(([message]) => String(message).includes("credited nothing"))
        .map((line) => JSON.stringify(line));
    } finally {
      setProcessLogger(null);
    }
  }

  async function expectLoss(reason: string, run: () => Promise<unknown>) {
    const losses = await lossesOf(run);
    expect(losses).toHaveLength(1);
    expect(losses[0]).toContain(reason);
    // no personal data in an error log
    expect(losses[0]).not.toContain(player.id);
  }

  test("an unknown claim is logged", async () => {
    const claim = { claimId: "", status: "open", expiresInMs: 0 };
    const customData = `${player.tenantId}:00000000-0000-4000-8000-000000000000`;

    await expectLoss("unknown-claim", () =>
      sendCallback(signer.signedCallbackUrl(callbackParams({ ...claim, customData }))),
    );
  });

  test("an own ad unit without user and custom data is logged, not taken for a ping", async () => {
    let status = 0;

    await expectLoss("unreadable-user-or-custom-data", async () => {
      status = await sendCallback(
        signer.signedCallbackUrl({
          ad_unit: OWN_AD_UNIT.split("/")[1] ?? "",
          transaction_id: nextTransactionId(),
        }),
      );
    });

    expect(status).toBe(200);
  });

  test("an ad unit of another placement confirms nothing and is logged", async () => {
    const claim = await startClaim("single");

    await expectLoss("wrong-ad-unit", () =>
      sendCallback(
        signer.signedCallbackUrl(
          callbackParams(claim, { ad_unit: OTHER_AD_UNIT.split("/")[1] ?? "" }),
        ),
      ),
    );

    expect((await readClaim(claim.claimId)).claim?.status).toBe("open");
  });

  test("a late callback is logged as expired", async () => {
    const claim = await startClaim("single");
    stack.clock?.advance({ minutes: 16 });
    await startClaim("single");

    await expectLoss("expired", () =>
      sendCallback(signer.signedCallbackUrl(callbackParams(claim))),
    );
  });

  test("a throwing reward is logged and answered with 500", async () => {
    const claim = await startClaim("single");
    failingRewardUserIds.add(player.id);
    let status = 0;

    await expectLoss("confirm-failed", async () => {
      status = await sendCallback(signer.signedCallbackUrl(callbackParams(claim)));
    });

    expect(status).toBe(500);
  });

  test("a repeated callback of a credited claim is not logged", async () => {
    const claim = await startClaim("single");
    const url = signer.signedCallbackUrl(callbackParams(claim));
    await sendCallback(url);

    expect(await lossesOf(() => sendCallback(url))).toEqual([]);
  });
});

describe("wiring", () => {
  // the stack of this file registers the feature and no extraRoutes at all
  test("the feature alone serves the callback, and only a signed one passes", async () => {
    const response = await stack.app.request(ads.callbackPath);

    expect(response.status).toBe(403);
    expect(await response.text()).toContain("ad_reward_signature_invalid");
  });

  test("the write API stays behind the login", async () => {
    const response = await stack.app.request("/api/write", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: AdRewardHandlers.confirmClaim, payload: {} }),
    });

    expect(response.status).toBe(401);
  });
});
