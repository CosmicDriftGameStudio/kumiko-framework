import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { AdRewardHandlers, AdRewardQueries } from "../constants.ts";
import { createAdReward } from "../feature.ts";
import { createAdmobTestSigner } from "../testing.ts";

const KNOWN_SUBJECT = "season-1";
const signer = createAdmobTestSigner();

const AD_UNIT = "ca-app-pub-3940256099942544/5224354917";
const book = async () => undefined;
const knownSubject = async (_ctx: unknown, _userId: string, subject: string) =>
  subject === KNOWN_SUBJECT;

const ads = createAdReward({
  placements: {
    season: {
      limit: { max: 1, per: "subject" },
      cooldownSeconds: 0,
      adUnitIds: { ios: null, android: AD_UNIT },
    },
    daily: {
      limit: { max: 1, per: "day" },
      cooldownSeconds: 0,
      adUnitIds: { ios: null, android: AD_UNIT },
    },
  },
  rewards: { season: book, daily: book },
  acceptsSubject: { season: knownSubject, daily: knownSubject },
  fetchVerifierKeys: signer.fetchVerifierKeys,
});

let stack: TestStack;
const player = createTestUser({ roles: ["User"], tenantId: testTenantId(301) });

beforeAll(async () => {
  stack = await setupTestStack({ features: [ads.feature] });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("start-claim subject check", () => {
  test("an unknown subject is refused and no claim is created", async () => {
    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "season", subject: "made-up" },
      player,
    );

    expect(refused.httpStatus).toBe(422);
    expect(refused.message).toContain("made-up");
    // The known subject still has its single slot: proves the refused attempt left no claim behind.
    const started = await stack.http.writeOk<{ claimId: string; status: string }>(
      AdRewardHandlers.startClaim,
      { placement: "season", subject: KNOWN_SUBJECT },
      player,
    );
    expect(started.status).toBe("open");
  });

  test("a daily placement refuses a subject its hook does not accept", async () => {
    const other = createTestUser({ roles: ["User"], tenantId: testTenantId(303) });

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "daily", subject: "ended-season" },
      other,
    );

    expect(refused.httpStatus).toBe(422);
    // The single daily slot is still free.
    await stack.http.writeOk(
      AdRewardHandlers.startClaim,
      { placement: "daily", subject: KNOWN_SUBJECT },
      other,
    );
  });

  test("a known subject creates the claim", async () => {
    const other = createTestUser({ roles: ["User"], tenantId: testTenantId(302) });

    const started = await stack.http.writeOk<{ claimId: string; status: string }>(
      AdRewardHandlers.startClaim,
      { placement: "season", subject: KNOWN_SUBJECT },
      other,
    );

    expect(started.status).toBe("open");
  });

  test("a claim of the same user in the system tenant is invisible to another tenant", async () => {
    const other = createTestUser({ roles: ["User"], tenantId: testTenantId(304) });
    const inSystemTenant = { ...other, tenantId: SYSTEM_TENANT_ID };
    const foreign = await stack.http.writeOk<{ claimId: string }>(
      AdRewardHandlers.startClaim,
      { placement: "daily" },
      inSystemTenant,
    );

    const read = await stack.http.queryOk<{ claim: unknown }>(
      AdRewardQueries.claim,
      { claimId: foreign.claimId },
      other,
    );
    expect(read.claim).toBeNull();
    const started = await stack.http.writeOk<{ status: string }>(
      AdRewardHandlers.startClaim,
      { placement: "daily" },
      other,
    );
    expect(started.status).toBe("open");
  });
});
