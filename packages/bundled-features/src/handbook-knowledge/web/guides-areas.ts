import { useAppFeatures, useTranslation, useUserRoles } from "@cosmicdrift/kumiko-renderer";
import { resolveNavigation } from "@cosmicdrift/kumiko-renderer/headless";
import { buildNavRegistrySliceForApp, type NavIconKey } from "@cosmicdrift/kumiko-renderer/web";
import { useMemo } from "react";
import { HANDBOOK_GUIDES_SCREEN_ID } from "./constants.ts";
import {
  featureOfQualifiedScreen,
  findScreenQualifiedName,
  type GuideArea,
  type GuideEntry,
  groupGuidesByArea,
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
      // Without the workspaces every app would look workspace-less and get the Administration group.
      source: { topLevel: slice.topLevel, byParent: slice.byParent },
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
