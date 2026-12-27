import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { createCallbackRoute } from "./callback-route.ts";
import { grantedEventSchema } from "./claim-grant.ts";
import { AD_REWARD_FEATURE, GRANTED_EVENT_SHORT } from "./constants.ts";
import { adRewardClaimEntity } from "./entity.ts";
import { createAllowanceQuery } from "./handlers/allowance.query.ts";
import { createClaimQuery } from "./handlers/claim.query.ts";
import { createConfirmClaimWrite } from "./handlers/confirm-claim.write.ts";
import { createReleaseClaimWrite } from "./handlers/release-claim.write.ts";
import { createStartClaimWrite } from "./handlers/start-claim.write.ts";
import {
  type AdRewardOptions,
  type ResolvedAdRewardOptions,
  resolveAdRewardOptions,
} from "./options.ts";

function defineAdRewardFeature(resolved: ResolvedAdRewardOptions): FeatureDefinition {
  return defineFeature(
    AD_REWARD_FEATURE,
    (r) => {
      r.describe(
        "Rewarded video ads whose reward is released only after AdMob's server-side verification (SSV). The app declares its placements once (`defineAdPlacements`: limit per day, per week or per subject such as a season, cooldown, ad unit per platform), server and app read the same value, and the server books a reward per placement in the transaction that confirms the claim. A player starts a claim (`ad-reward:write:start-claim`, which hands out a still open claim again instead of a second one), shows the video with the returned `customData` as AdMob custom_data and the user id as user_id, and polls `ad-reward:query:claim`; `ad-reward:query:allowance` tells how many videos are left, `ad-reward:write:release-claim` gives up an open claim. The feature serves the signed callback itself (default path `/api/ssv/admob`, nothing to mount): the route checks the signature against Google's cached public keys, confirms a claim only for an ad unit of its own placement, and logs every verified callback that credits nothing. A confirmed claim emits `ad-reward:event:granted` ({ placement, userId, claimId, source, subject? }). The optional `isOpen` hook switches new claims off; the optional `skipsVideo` hook confirms a claim at once without a video (for example for paying users). Not covered: interstitials, banners, other ad networks.",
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
      r.writeHandler(createReleaseClaimWrite());
      r.queryHandler(createClaimQuery(resolved));
      r.queryHandler(createAllowanceQuery(resolved));
      r.signatureRoute(createCallbackRoute(resolved));
    },
    { dedupeOptions: {} },
  );
}

export type AdReward = {
  readonly feature: FeatureDefinition;
  /** Enter `https://<host><callbackPath>` as SSV callback URL of every ad unit. */
  readonly callbackPath: string;
};

export function createAdReward<Name extends string>(options: AdRewardOptions<Name>): AdReward {
  const resolved = resolveAdRewardOptions(options);
  return {
    feature: defineAdRewardFeature(resolved),
    callbackPath: resolved.callbackPath,
  };
}
