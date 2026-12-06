import {
  type AdRewardOptions,
  GRANTED_EVENT_QN,
  grantedEventSchema,
} from "@cosmicdrift/kumiko-bundled-features/ad-reward";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

export const OWN_AD_UNIT_ID = "ca-app-pub-3940256099942544/5224354917";

export const COINS_PER_PLACEMENT: Readonly<Record<string, number>> = {
  "extra-coins": 50,
  "daily-bonus": 200,
};

/** Users the app treats as paying; they get the reward without a video. */
export const subscriberIds = new Set<string>();

/** What the app's reaction booked, by user. A real app writes its own wallet entity here. */
export const coinsByUser = new Map<string, number>();

export function adRewardOptions(overrides: Partial<AdRewardOptions> = {}): AdRewardOptions {
  return {
    placements: {
      "extra-coins": { limit: { max: 3, per: "day" }, cooldownSeconds: 120 },
      "daily-bonus": { limit: { max: 1, per: "day" }, cooldownSeconds: 0 },
    },
    adUnitIds: [OWN_AD_UNIT_ID],
    skipsVideo: async (_ctx, userId) => subscriberIds.has(userId),
    ...overrides,
  };
}

// The reward is the app's reaction to the granted event, not a feature setting: the event fires
// after the claim is confirmed by Google's callback (or skipped for a subscriber), exactly once.
export const coinShopFeature = defineFeature("coin-shop", (r) => {
  r.requires({ features: ["ad-reward"] });
  r.multiStreamProjection({
    name: "credit-coins-for-granted-ad",
    apply: {
      [GRANTED_EVENT_QN]: async (event) => {
        const granted = grantedEventSchema.parse(event.payload);
        const coins = COINS_PER_PLACEMENT[granted.placement] ?? 0;
        coinsByUser.set(granted.userId, (coinsByUser.get(granted.userId) ?? 0) + coins);
      },
    },
  });
});
