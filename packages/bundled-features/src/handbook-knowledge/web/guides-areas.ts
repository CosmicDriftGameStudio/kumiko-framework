import { useAppFeatures, useTranslation, useUserRoles } from "@cosmicdrift/kumiko-renderer";
import { resolveNavigation } from "@cosmicdrift/kumiko-renderer/headless";
import { buildNavRegistrySliceForApp, type NavIconKey } from "@cosmicdrift/kumiko-renderer/web";
import { useMemo } from "react";
import { HANDBOOK_GUIDES_SCREEN_ID } from "../constants.ts";
import {
  featureOfQualifiedScreen,
  findScreenQualifiedName,
  type GuideArea,
  type GuideEntry,
  groupGuidesByArea,
  guidesForScreen,
  localScreenId,
} from "./guides-model.ts";

function navIconOf(
  topLevel: readonly { readonly id: string; readonly icon?: NavIconKey }[],
  areaKey: string,
): NavIconKey | undefined {
  return topLevel.find((entry) => entry.id === areaKey)?.icon;
}

// The areas are the top-level nav groups of everything the user may see, minus the one that
// holds the guides screen itself. The renderer does not expose the workspace split to custom screens.
export function useGuideAreas(processes: readonly GuideEntry[]): {
  readonly areas: readonly GuideArea[];
  readonly iconOf: (areaKey: string) => NavIconKey | undefined;
} {
  const features = useAppFeatures();
  const roles = useUserRoles();
  const t = useTranslation();
  return useMemo(() => {
    const slice = buildNavRegistrySliceForApp({ features });
    const tree = resolveNavigation({
      source: slice,
      ...(roles !== undefined && { user: { id: "current-user", roles } }),
    });
    return {
      areas: groupGuidesByArea(
        processes,
        tree,
        HANDBOOK_GUIDES_SCREEN_ID,
        (screenId) => {
          const qualified = findScreenQualifiedName(features, screenId);
          return qualified === undefined ? undefined : featureOfQualifiedScreen(qualified);
        },
        (label) => t(label),
      ),
      iconOf: (areaKey: string) => navIconOf(slice.topLevel, areaKey),
    };
  }, [features, roles, processes, t]);
}

export function useGuidesForScreen(
  processes: readonly GuideEntry[],
  qualifiedScreenId: string | undefined,
): readonly GuideEntry[] {
  const features = useAppFeatures();
  if (qualifiedScreenId === undefined) return [];
  const feature = featureOfQualifiedScreen(qualifiedScreenId);
  return guidesForScreen(
    processes,
    localScreenId(qualifiedScreenId),
    feature === undefined
      ? undefined
      : {
          feature,
          featureOfScreen: (screenId) => {
            const qualified = findScreenQualifiedName(features, screenId);
            return qualified === undefined ? undefined : featureOfQualifiedScreen(qualified);
          },
        },
  );
}
