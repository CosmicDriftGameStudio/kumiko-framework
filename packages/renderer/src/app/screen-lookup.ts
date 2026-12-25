import type { FeatureSchema } from "./feature-schema.ts";
import { findDetailForScreen } from "./nav.tsx";
import { lastSegment } from "./qn.ts";
import { qualifyScreenId } from "./qualify-screen-id.ts";

type ScreenDef = FeatureSchema["screens"][number];

// Finds the feature that owns a fully qualified ScreenQn.
// Returns undefined if the screen isn't declared in any feature schema —
// KumikoScreen then renders the "Screen not found" banner.
export function findOwnerFeature(
  features: readonly FeatureSchema[],
  qn: string,
): FeatureSchema | undefined {
  for (const feature of features) {
    for (const s of feature.screens) {
      if (qualifyScreenId(feature.featureName, s.id) === qn) return feature;
    }
  }
  return undefined;
}

// Single source for "which entityEdit screen does a row click land on", shared
// by the click handler and hasRowClickTarget so a row never looks clickable
// without a target (or the reverse).
export function findEditScreenForEntity(
  features: readonly FeatureSchema[],
  entityName: string,
): ScreenDef | undefined {
  for (const feature of features) {
    const editScreen = feature.screens.find(
      (s) => s.type === "entityEdit" && s.entity === entityName,
    );
    if (editScreen) return editScreen;
  }
  return undefined;
}

/** Screen the framework's own row click opens: the detail page, else the edit form. */
export function rowTargetScreenIdFor(
  features: readonly FeatureSchema[],
  entityName: string,
): string | undefined {
  return (
    findDetailForScreen(features, entityName)?.screenId ??
    findEditScreenForEntity(features, entityName)?.id
  );
}

/** Whether a tap on the row already gets the user to this edit screen. */
export function rowTargetReachesEdit(
  rowTargetScreenId: string,
  features: readonly FeatureSchema[],
  editScreen: { readonly id: string; readonly entity: string },
): boolean {
  if (lastSegment(rowTargetScreenId) === lastSegment(editScreen.id)) return true;
  // A projectionDetail offers the edit screen in its header only for its `detailFor` entity.
  return features.some((feature) =>
    feature.screens.some(
      (screen) =>
        screen.type === "projectionDetail" &&
        screen.detailFor === editScreen.entity &&
        lastSegment(screen.id) === lastSegment(rowTargetScreenId),
    ),
  );
}
