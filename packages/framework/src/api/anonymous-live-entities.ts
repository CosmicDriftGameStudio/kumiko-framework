import { hasAccess } from "../engine/access.ts";
import { ANONYMOUS_ROLE } from "../engine/system-user.ts";
import type { Registry } from "../engine/types/index.ts";

const ANONYMOUS_PRINCIPAL = { roles: [ANONYMOUS_ROLE] } as const;

// Entities an anonymous /api/sse connection may receive change signals for:
// only those an anonymously callable query declares via liveEntities or liveSources. No
// inference from the query name, because a signal carries the id of every
// row of the entity, including rows that query filters out (drafts).
export function collectAnonymousLiveEntities(registry: Registry): ReadonlySet<string> {
  const entities = new Set<string>();
  for (const handler of registry.getAllQueryHandlers().values()) {
    if (handler.dispatchOnly || !hasAccess(ANONYMOUS_PRINCIPAL, handler.access)) continue;
    for (const entityName of handler.liveEntities ?? []) entities.add(entityName);
    for (const sourceName of handler.liveSources ?? []) entities.add(sourceName);
  }
  return entities;
}
