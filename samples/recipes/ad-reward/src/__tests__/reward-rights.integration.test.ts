// What a reward may call. After a video it runs as the system user, after a skipped one as the player.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createSystemUser, defineFeature, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { type Logger, setProcessLogger } from "@cosmicdrift/kumiko-framework/logging";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  AdRewardHandlers,
  AdRewardQueries,
  createAdReward,
  defineAdPlacements,
  type GrantedHook,
} from "@cosmicdrift/kumiko-gaming-ads";
import { createAdmobTestSigner } from "@cosmicdrift/kumiko-gaming-ads/testing";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";

const signer = createAdmobTestSigner();
const AD_UNIT = "ca-app-pub-3940256099942544/5224354917";
const booked: string[] = [];
const skippingUserIds = new Set<string>();

const wallet = defineFeature("wallet", (r) => {
  for (const [name, roles] of [
    ["player-only", ["User"]],
    ["player-or-reward", ["User", SYSTEM_ROLE]],
    ["admin-only", ["Admin"]],
  ] as const) {
    r.writeHandler({
      name,
      schema: z.object({ claimId: z.string() }),
      access: { roles },
      handler: async (event) => {
        booked.push(event.payload.claimId);
        return { isSuccess: true as const, data: {} };
      },
    });
  }
});

// Stands for the handler a game calls; changing it is the deployed fix between two callbacks.
let bookingHandler = "wallet:write:player-only";

// Ignores the result on purpose: the package has to notice the refusal itself.
const book =
  (handler: () => string): GrantedHook =>
  async (ctx, claim) => {
    await ctx.dispatch.write(handler(), { claimId: claim.claimId });
    return undefined;
  };

const placement = {
  limit: { max: 5, per: "day" },
  cooldownSeconds: 0,
  adUnitIds: { ios: null, android: AD_UNIT },
} as const;

const ads = createAdReward({
  placements: defineAdPlacements({
    own: placement,
    listed: placement,
    admin: placement,
    switched: placement,
  }),
  rewards: {
    own: book(() => bookingHandler),
    listed: book(() => "wallet:write:player-or-reward"),
    admin: book(() => "wallet:write:admin-only"),
    switched: async (ctx, claim) => {
      const other = createSystemUser(ctx.user.tenantId, ["User"]);
      await ctx.dispatch
        .writeAs(other, "wallet:write:player-only", { claimId: claim.claimId })
        .catch(() => undefined);
      return undefined;
    },
  },
  fetchVerifierKeys: signer.fetchVerifierKeys,
  skipsVideo: async (_ctx, userId) => skippingUserIds.has(userId),
});

type StartedClaim = { claimId: string; status: string; customData: string };

let stack: TestStack;
let tenantCounter = 260;
let player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });

beforeAll(async () => {
  stack = await setupTestStack({ features: [ads.feature, wallet] });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  tenantCounter += 1;
  player = createTestUser({ roles: ["User"], tenantId: testTenantId(tenantCounter) });
  booked.length = 0;
  skippingUserIds.clear();
  bookingHandler = "wallet:write:player-only";
});

function startClaim(name: string) {
  return stack.http.writeOk<StartedClaim>(AdRewardHandlers.startClaim, { placement: name }, player);
}

function callbackUrlFor(claim: StartedClaim) {
  return signer.signedCallbackUrl({
    ad_network: "5450213213286189855",
    ad_unit: "5224354917",
    custom_data: claim.customData,
    reward_amount: "1",
    timestamp: "1780000000000",
    transaction_id: `tx-${claim.claimId}`,
    user_id: player.id,
  });
}

async function watchVideo(claim: StartedClaim) {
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
    const { status } = await stack.app.request(callbackUrlFor(claim));
    const losses = logged
      .filter(([message]) => String(message).includes("credited nothing"))
      .map((line) => JSON.stringify(line));
    return { status, losses };
  } finally {
    setProcessLogger(null);
  }
}

async function statusOf(claim: StartedClaim) {
  const read = await stack.http.queryOk<{ claim: { status: string } }>(
    AdRewardQueries.claim,
    { claimId: claim.claimId },
    player,
  );
  return read.claim.status;
}

describe("what a reward may call", () => {
  test("a refused write leaves the claim open and is logged, the retry after the fix rewards", async () => {
    const claim = await startClaim("own");

    const refused = await watchVideo(claim);

    expect(refused.status).toBe(500);
    expect(refused.losses).toHaveLength(1);
    expect(refused.losses[0]).toContain("reward-write-rejected");
    expect(refused.losses[0]).toContain("wallet:write:player-only");
    expect(refused.losses[0]).toContain("access_denied");
    expect(refused.losses[0]).toContain("SYSTEM_ROLE or call a function");
    expect(refused.losses[0]).not.toContain(player.id);
    expect(await statusOf(claim)).toBe("open");
    expect(booked).toEqual([]);

    bookingHandler = "wallet:write:player-or-reward";

    expect(await watchVideo(claim)).toEqual({ status: 200, losses: [] });
    expect(await statusOf(claim)).toBe("confirmed");
    expect(booked).toEqual([claim.claimId]);
  });

  test("a handler that allows the system role is reached after a video", async () => {
    const claim = await startClaim("listed");

    expect((await watchVideo(claim)).status).toBe(200);
    expect(booked).toEqual([claim.claimId]);
  });

  test("a denied identity switch the reward swallows fails the reward too", async () => {
    const claim = await startClaim("switched");

    const refused = await watchVideo(claim);

    expect(refused.status).toBe(500);
    expect(refused.losses[0]).toContain("reward-write-rejected");
    expect(await statusOf(claim)).toBe("open");
  });

  test("after a skipped video the reward runs as the player", async () => {
    skippingUserIds.add(player.id);

    const claim = await startClaim("own");

    expect(claim.status).toBe("confirmed");
    expect(booked).toEqual([claim.claimId]);
  });

  test("a refused write after a skipped video fails the start with the reason", async () => {
    skippingUserIds.add(player.id);

    const refused = await stack.http.writeErr(
      AdRewardHandlers.startClaim,
      { placement: "admin" },
      player,
    );

    expect(refused.httpStatus).toBe(422);
    expect(refused.details).toMatchObject({
      reason: "reward_write_rejected",
      handler: "wallet:write:admin-only",
    });
  });
});
