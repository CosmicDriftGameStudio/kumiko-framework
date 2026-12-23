import type { FeatureBuilderState } from "./feature-builder-state.ts";
import { buildExtensionMethods } from "./feature-extension-methods.ts";
import { buildHookMethods } from "./feature-hook-methods.ts";
import { buildProjectionMethods } from "./feature-projection-methods.ts";
import { buildRouteMethods } from "./feature-route-methods.ts";
import { buildScreenMethods } from "./feature-screen-methods.ts";
import { buildStoreTableMethods } from "./feature-store-table-methods.ts";

// Builds hooks/extensions/projections/screens/nav/workspace/tables/tree-actions
// registrar methods.
export function buildUiExtensionsMethods<TName extends string>(
  state: FeatureBuilderState,
  name: TName,
) {
  return {
    ...buildHookMethods(state, name),
    ...buildExtensionMethods(state, name),
    ...buildProjectionMethods(state, name),
    ...buildScreenMethods(state, name),
    ...buildRouteMethods(state, name),
    ...buildStoreTableMethods(state, name),
  };
}
