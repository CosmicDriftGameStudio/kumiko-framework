import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { DEFINITION_UI_EXTENSION_RULES } from "./definition-ui-extensions-rules.ts";

// A typo in `allow` would otherwise show up as a refused call at runtime, long after boot.
export function validateHttpRouteSystemDispatch(
  feature: FeatureDefinition,
  writeQns: ReadonlySet<string>,
  queryQns: ReadonlyMap<string, unknown>,
): void {
  const declarations = [
    {
      verb: "httpRoute",
      routes: feature.httpRoutes,
      rule: DEFINITION_UI_EXTENSION_RULES.httpRouteSystemDispatchUnknownHandler,
    },
    {
      verb: "signatureRoute",
      routes: feature.signatureRoutes,
      rule: DEFINITION_UI_EXTENSION_RULES.signatureRouteSystemDispatchUnknownHandler,
    },
  ] as const;
  for (const { verb, routes, rule } of declarations) {
    for (const [key, route] of Object.entries(routes ?? {})) {
      for (const qn of route.systemDispatch?.allow ?? []) {
        if (writeQns.has(qn) || queryQns.has(qn)) continue;
        throw bootRuleError(rule, {
          message: `[Feature ${feature.name}] ${verb} "${key}" allows system dispatch to "${qn}", which is no registered write or query handler.`,
        });
      }
    }
  }
}
