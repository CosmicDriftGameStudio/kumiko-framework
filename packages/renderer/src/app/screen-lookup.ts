import type { FeatureSchema } from "./feature-schema.ts";
import { findDetailForScreen } from "./nav.tsx";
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

// Row clicks the framework routes itself (detail page, else edit form); an app's own handler is not in here.
const entityRowClicks = new WeakSet<object>();

export function markEntityRowClick<T extends object>(handler: T): T {
  entityRowClicks.add(handler);
  return handler;
}

/** Whether a tap on the row already gets the user to this edit screen. */
export function rowClickReachesEdit(
  onRowClick: object | undefined,
  features: readonly FeatureSchema[],
  entityName: string,
  editScreenId: string,
): boolean {
  if (onRowClick === undefined || !entityRowClicks.has(onRowClick)) return false;
  const detail = findDetailForScreen(features, entityName)?.screen;
  if (detail === undefined) {
    return findEditScreenForEntity(features, entityName)?.id === editScreenId;
  }
  // A projectionDetail offers the entity's edit screen in its header by itself.
  return detail.type === "projectionDetail" || detail.id === editScreenId;
}
