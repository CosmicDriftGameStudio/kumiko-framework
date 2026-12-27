import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createGameGrants } from "@cosmicdrift/kumiko-gaming/grants";
import {
  type AdRewardOptions,
  createAdReward,
  defineAdPlacements,
  type GrantedHook,
} from "@cosmicdrift/kumiko-gaming-ads";
import * as z from "zod";

// Google's public demo units. The file holds data only, so the app imports the same value.
const AD_UNIT_IDS = {
  ios: "ca-app-pub-3940256099942544/1712485313",
  android: "ca-app-pub-3940256099942544/5224354917",
} as const;

export const placements = defineAdPlacements({
  "extra-coins": { limit: { max: 3, per: "day" }, cooldownSeconds: 120, adUnitIds: AD_UNIT_IDS },
  "daily-bonus": { limit: { max: 1, per: "day" }, cooldownSeconds: 0, adUnitIds: AD_UNIT_IDS },
  "bonus-chest": { limit: { max: 1, per: "day" }, cooldownSeconds: 0, adUnitIds: AD_UNIT_IDS },
});

type PlacementName = keyof typeof placements;

/** Users the app treats as paying; they get the reward without a video. */
export const subscriberIds = new Set<string>();

export const rewards = createGameGrants({
  content: z.object({ coins: z.number().int(), chests: z.number().int() }),
});

// Booked in the transaction that confirms the claim: a confirmed claim never lacks its reward.
function give(content: { coins: number; chests: number }): GrantedHook {
  return async (ctx, claim) => {
    await rewards.give(ctx, claim.userId, claim.claimId, content);
    return undefined;
  };
}

export function adRewardOptions(
  overrides: Partial<AdRewardOptions<PlacementName>> = {},
): AdRewardOptions<PlacementName> {
  return {
    placements,
    // A missing or unknown placement here is a type error and throws at startup.
    rewards: {
      "extra-coins": give({ coins: 50, chests: 0 }),
      "daily-bonus": give({ coins: 200, chests: 0 }),
      "bonus-chest": give({ coins: 0, chests: 1 }),
    },
    skipsVideo: async (_ctx, userId) => subscriberIds.has(userId),
    ...overrides,
  };
}

export function adReward(overrides: Partial<AdRewardOptions<PlacementName>> = {}) {
  return createAdReward(adRewardOptions(overrides));
}

export const coinShopFeature = defineFeature("coin-shop", (r) => {
  r.requires({ features: ["ad-reward", "game-grants"] });
  r.writeHandler({
    name: "collect-rewards",
    schema: z.object({}),
    access: { roles: ["User"] },
    handler: async (_event, ctx) => ({
      isSuccess: true as const,
      data: { collected: await rewards.claim(ctx) },
    }),
  });
});
