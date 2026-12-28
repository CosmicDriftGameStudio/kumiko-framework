import { describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import { type FeatureDefinition, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { defineAdPlacements } from "../contract.ts";
import { createAdReward } from "../feature.ts";
import { adRewardUserDataFeature } from "../user-data-feature.ts";

const placement = {
  limit: { max: 1, per: "day" as const },
  cooldownSeconds: 0,
  adUnitIds: { ios: null, android: null },
};
const book = async () => undefined;

function exampleFeature() {
  return createAdReward({ placements: { example: placement }, rewards: { example: book } }).feature;
}

function bootWithUserDataRights(extra: readonly FeatureDefinition[]) {
  const features = composeFeatures(
    [
      exampleFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createFilesFeature(),
      createFileFoundationFeature(),
      createDataRetentionFeature(),
      createComplianceProfilesFeature(),
      createUserDataRightsDefaultsFeature(),
      createUserDataRightsFeature({ mailDefaults: { appName: "Boot test" } }),
      ...extra,
    ],
    { includeBundled: true },
  );
  validateBoot(features, { requireFieldValueTranslations: true });
}

describe("ad-reward boot", () => {
  test("boot validates with the claim entity and its select options", () => {
    const features = composeFeatures([exampleFeature()], { includeBundled: true });
    expect(() => validateBoot(features, { requireFieldValueTranslations: true })).not.toThrow();
  });

  test("a placement limited per subject without acceptsSubject throws at setup", () => {
    expect(() =>
      createAdReward({
        placements: { season: { ...placement, limit: { max: 1, per: "subject" } } },
        rewards: { season: book },
      }),
    ).toThrow(/season.*acceptsSubject/);
  });

  test("a placement without a reward is a type error and throws at setup", () => {
    const declared = { example: placement, chest: placement };
    // @ts-expect-error -- `chest` has no reward
    const incomplete = () => createAdReward({ placements: declared, rewards: { example: book } });
    expect(incomplete).toThrow(/chest.*rewards/);
  });

  test("a reward for an undeclared placement is a type error and throws at setup", () => {
    expect(() =>
      createAdReward({
        placements: { example: placement },
        // @ts-expect-error -- not a declared placement
        rewards: { example: book, typo: book },
      }),
    ).toThrow(/rewards has an entry "typo".*declared: example/);
  });

  test("a subject hook for an undeclared placement is only a type error", () => {
    expect(() =>
      createAdReward({
        placements: { example: placement },
        rewards: { example: book },
        // @ts-expect-error -- not a declared placement
        acceptsSubject: { typo: async () => true },
      }),
    ).not.toThrow();
  });

  test.each([{ claimRenewSeconds: 119 }, { claimRenewSeconds: 900 }, { claimTtlSeconds: 120 }])(
    "a renew threshold the client or the time to live rules out throws: %o",
    (timing) => {
      expect(() =>
        createAdReward({
          placements: { example: placement },
          rewards: { example: book },
          ...timing,
        }),
      ).toThrow(/claimRenewSeconds/);
    },
  );

  test.each(["0", "ca-app-pub-XXXX/YYYY", "5224354917"])(
    "a declaration with the ad unit id %s throws",
    (unit) => {
      expect(() =>
        defineAdPlacements({ example: { ...placement, adUnitIds: { ios: unit, android: null } } }),
      ).toThrow(/adUnitIds\.ios/);
    },
  );

  test("with user-data-rights mounted, boot passes only when the ad-reward user data feature is mounted", () => {
    expect(() => bootWithUserDataRights([adRewardUserDataFeature])).not.toThrow();
    expect(() => bootWithUserDataRights([])).toThrow(
      /Entity "ad-reward-claim".*no feature registers an EXT_USER_DATA hook/s,
    );
  });
});
