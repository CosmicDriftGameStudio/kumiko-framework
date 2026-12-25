import type { FeatureSchema } from "./feature-schema.ts";
import { findDetailForScreen } from "./nav.tsx";
import { lastSegment } from "./qn.ts";
import { qualifyScreenId } from "./qualify-screen-id.ts";
import { screenAccessAllows } from "./screen-access.ts";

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
  userRoles: readonly string[] | undefined,
): boolean {
  if (lastSegment(rowTargetScreenId) === lastSegment(editScreen.id)) return true;
  const opensEdit = (action: { readonly kind?: string; readonly screen?: unknown }): boolean =>
    action.kind === "navigate" &&
    typeof action.screen === "string" &&
    lastSegment(action.screen) === lastSegment(editScreen.id);
  // A projectionDetail adds the edit screen to its header only for its `detailFor` entity;
  // otherwise one of its declared actions has to lead there.
  return features.some((feature) =>
    feature.screens.some(
      (screen) =>
        screen.type === "projectionDetail" &&
        lastSegment(screen.id) === lastSegment(rowTargetScreenId) &&
        screenAccessAllows(screen.access, userRoles) &&
        (screen.detailFor === editScreen.entity ||
          [
            ...(screen.actions ?? []),
            ...screen.layout.sections.flatMap((section) =>
              section.kind === "fields" || section.kind === undefined
                ? (section.actions ?? [])
                : [],
            ),
          ].some(opensEdit)),
    ),
  );
}
