// Boot check on the wiring of extension preSave hooks.

import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { HANDLER_ACCESS_RULES } from "./entity-handler-access-rules.ts";

/** Extensions with preSave must target an entity that has mapped write handlers. */
export function validateExtensionPreSaveWiring(features: readonly FeatureDefinition[]): void {
  const extensionsWithPreSave = new Set(
    features.flatMap((f) =>
      Object.entries(f.registrarExtensions ?? {})
        .filter(([, def]) => def.hooks?.preSave)
        .map(([extensionName]) => extensionName),
    ),
  );
  // skip: no extensions declare preSave hooks — nothing to validate
  if (extensionsWithPreSave.size === 0) return;

  const entitiesWithMappedWrites = new Set(
    features.flatMap((f) =>
      Object.entries(f.handlerEntityMappings ?? {})
        .filter(([handlerName]) => handlerName in (f.writeHandlers ?? {}))
        .map(([, entityName]) => entityName),
    ),
  );

  for (const f of features) {
    for (const usage of f.extensionUsages) {
      if (!extensionsWithPreSave.has(usage.extensionName)) continue;
      if (!entitiesWithMappedWrites.has(usage.entityName)) {
        throw bootRuleError(HANDLER_ACCESS_RULES.presaveWithoutMappedWrite, {
          message:
            `Feature "${f.name}" uses extension "${usage.extensionName}" with preSave on entity "${usage.entityName}" ` +
            `but no write handler is entity-mapped to "${usage.entityName}". ` +
            `Use create/update/delete on a matching entity or name the handler "entity:verb".`,
        });
      }
    }
  }
}
