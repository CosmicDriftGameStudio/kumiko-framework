import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { DEFINITION_UI_EXTENSION_RULES } from "./definition-ui-extensions-rules.ts";

// A typo in `allow` would otherwise show up as a refused call at runtime, long after boot.
export function validateHttpRouteSystemDispatch(
  feature: FeatureDefinition,
  writeQns: ReadonlySet<string>,
  queryQns: ReadonlyMap<string, unknown>,
): void {
  for (const [key, route] of Object.entries(feature.httpRoutes)) {
    for (const qn of route.systemDispatch?.allow ?? []) {
      if (writeQns.has(qn) || queryQns.has(qn)) continue;
      throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRouteSystemDispatchUnknownHandler, {
        message: `[Feature ${feature.name}] httpRoute "${key}" allows system dispatch to "${qn}", which is no registered write or query handler.`,
      });
    }
  }
}
