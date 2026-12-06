import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { grantedEventSchema } from "./claim-grant.ts";
import { AD_REWARD_FEATURE, GRANTED_EVENT_SHORT } from "./constants.ts";
import { adRewardClaimEntity } from "./entity.ts";
import { createClaimQuery } from "./handlers/claim.query.ts";
import { createConfirmClaimWrite } from "./handlers/confirm-claim.write.ts";
import { createStartClaimWrite } from "./handlers/start-claim.write.ts";
import { type AdRewardOptions, resolveAdRewardOptions } from "./options.ts";

export function createAdRewardFeature(options: AdRewardOptions): FeatureDefinition {
  const resolved = resolveAdRewardOptions(options);
  return defineFeature(
    AD_REWARD_FEATURE,
    (r) => {
      r.describe(
        "Rewarded video ads whose reward is released only after AdMob's server-side verification (SSV). The app declares placements with a limit per day or week and a cooldown; a player starts a claim for a placement (`ad-reward:write:start-claim`, refused when limit or cooldown is used up, counted under a per-user lock), shows the video with the returned `customData` as AdMob custom_data and the user id as user_id, and polls `ad-reward:query:claim` until the claim is confirmed or rejected. The signed callback hits the route from `createAdRewardCallbackRoute` (mounted by the app via `extraRoutes`, default path `/ssv/admob`), which checks the signature against Google's cached public keys (URL configurable), refuses ad units the app does not own and confirms the claim once; a forged, repeated or foreign callback confirms nothing. A confirmed claim emits `ad-reward:event:granted` ({ placement, userId, claimId, source }); what the reward does is the app's reaction to that event. The optional `skipsVideo` hook confirms a claim at once without a video (for example for paying users); limit and cooldown still apply. Not covered: interstitials, banners, other ad networks.",
      );
      r.uiHints({
        displayLabel: "Ad Reward · Rewarded Ads",
        category: "operations",
        recommended: false,
      });
      r.entity(adRewardClaimEntity);
      const granted = r.defineEvent(GRANTED_EVENT_SHORT, grantedEventSchema, {
        piiFields: "none",
      });
      r.writeHandler(createStartClaimWrite(resolved, granted));
      r.writeHandler(createConfirmClaimWrite(resolved, granted));
      r.queryHandler(createClaimQuery(resolved));
    },
    { dedupeOptions: {} },
  );
}
