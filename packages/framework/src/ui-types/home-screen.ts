import type { FeatureSchema } from "./app-schema.ts";

type HomeScreenFeature = Pick<FeatureSchema, "featureName"> & {
  readonly screens: readonly { readonly id: string }[];
  readonly navs?: readonly Pick<
    NonNullable<FeatureSchema["navs"]>[number],
    "screen" | "home" | "order"
  >[];
};

// Same rule as the renderer's qualifyScreenId: a nav `screen` is either already
// qualified or the bare short id of its own feature.
function qualifiedScreenQn(featureName: string, screen: string): string {
  return screen.includes(":screen:") ? screen : `${featureName}:screen:${screen}`;
}

type HomeCandidate = {
  readonly screenQn: string;
  readonly order: number;
  readonly featureIndex: number;
  readonly navIndex: number;
};

// `features` is the schema the session received, already stripped of navs and
// screens its roles cannot reach, so no access check is needed here. A nav whose
// screen is missing from its feature is skipped.
export function resolveHomeScreenQn(features: readonly HomeScreenFeature[]): string | undefined {
  const candidates: HomeCandidate[] = [];
  features.forEach((feature, featureIndex) => {
    (feature.navs ?? []).forEach((nav, navIndex) => {
      if (nav.home !== true || nav.screen === undefined) return;
      const screenQn = qualifiedScreenQn(feature.featureName, nav.screen);
      const screenExists = feature.screens.some(
        (screen) => qualifiedScreenQn(feature.featureName, screen.id) === screenQn,
      );
      if (!screenExists) return;
      candidates.push({ screenQn, order: nav.order ?? 0, featureIndex, navIndex });
    });
  });
  candidates.sort(
    (a, b) => a.order - b.order || a.featureIndex - b.featureIndex || a.navIndex - b.navIndex,
  );
  return candidates[0]?.screenQn;
}
