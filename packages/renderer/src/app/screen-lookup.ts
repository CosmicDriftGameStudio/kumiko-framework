import type { FeatureSchema } from "./feature-schema.ts";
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
