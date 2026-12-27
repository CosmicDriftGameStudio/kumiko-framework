// EXT_USER_DATA export/delete hooks for the ad-reward-claim entity as a standalone feature: mount
// it alongside ad-reward + user-data-rights so a user's claims are part of the data export and the
// erasure. Kept separate from ad-reward so consumers without the user-data-rights stack don't pull
// a hard dependency.

import { defineFeature, EXT_USER_DATA } from "@cosmicdrift/kumiko-framework/engine";
import { AD_REWARD_FEATURE, CLAIM_ENTITY_NAME } from "./constants.ts";
import {
  adRewardClaimDeleteHook,
  adRewardClaimExportHook,
} from "./hooks/ad-reward-claim.userdata-hook.ts";

export const adRewardUserDataFeature = defineFeature("ad-reward-user-data", (r) => {
  r.describe(
    "GDPR (Art. 20 export / Art. 17 erasure) coverage for ad-reward's `ad-reward-claim` entity. Mounts the EXT_USER_DATA export + delete hooks so a user's rewarded-ad claims (placement, subject, status, times) are included in the data export; both `delete` and `anonymize` forget the user's claims, since they only feed per-user limit and cooldown counters. Kept separate from `ad-reward` so consumers without the user-data-rights pipeline don't pull a hard dependency; requires `ad-reward`, `user-data-rights`.",
  );
  r.requires({ features: [AD_REWARD_FEATURE, "user-data-rights"] });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: CLAIM_ENTITY_NAME,
    export: adRewardClaimExportHook,
    delete: adRewardClaimDeleteHook,
  });
});
