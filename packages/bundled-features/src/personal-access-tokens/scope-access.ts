import { qnMatches } from "@cosmicdrift/kumiko-framework/api";
import {
  type HandlerContext,
  hasAccess,
  type QueryHandlerDef,
  type SessionUser,
  type WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import { isTenantBoundBlockedHandler } from "../shared/index.ts";
import type { PatCreateFormLevel, PatCreateFormScope } from "./web/create-form-data.ts";
import {
  PAT_SCOPE_READ_ONLY_DESCRIPTION_KEY,
  patScopeDescriptionKey,
  patScopeLabelKey,
  patScopeOptionKey,
  patScopeSummaryKey,
} from "./web/i18n.ts";
import type { PatLevel, PatScopeConfig, PatScopeDef } from "./web/scopes.ts";

export function listScopeDomains(scopes: PatScopeConfig) {
  return Object.entries(scopes).map(([name, def]) => ({
    name,
    label: def.label,
    canWrite: (def.write?.length ?? 0) > 0,
  }));
}

type Caller = {
  readonly registry: HandlerContext["registry"];
  readonly user: Pick<SessionUser, "roles">;
  readonly hasFeature: HandlerContext["hasFeature"];
};

// Known limit: a handler that refuses tokens only in its body (refuseTokenSession) still counts.
async function callableByToken<TDef extends QueryHandlerDef | WriteHandlerDef>(
  handlers: ReadonlyMap<string, TDef>,
  { registry, user, hasFeature }: Caller,
): Promise<readonly (readonly [string, TDef])[]> {
  const reachable = [...handlers].filter(
    ([qn, def]) =>
      hasAccess(user, def.access) &&
      !def.dispatchOnly &&
      !isTenantBoundBlockedHandler(registry, qn, def),
  );
  const enabled = await Promise.all(
    reachable.map(async ([qn]) => {
      const feature = registry.getHandlerFeature(qn);
      return feature === undefined || (await hasFeature(feature));
    }),
  );
  return reachable.filter((_, index) => enabled[index]);
}

// Ordered by the declared globs, so the app decides which handler comes first.
function matching<TDef>(
  handlers: readonly (readonly [string, TDef])[],
  globs: readonly string[],
): readonly (readonly [string, TDef])[] {
  return globs.flatMap((glob) => handlers.filter(([qn]) => qnMatches(glob, qn)));
}

function formLevel(domain: string, def: PatScopeDef, level: PatLevel): PatCreateFormLevel {
  const hasSummary = def.summary?.[level] !== undefined;
  const summaryKey = hasSummary
    ? patScopeSummaryKey(domain, level)
    : patScopeOptionKey(domain, level);
  return { level, summaryKey };
}

function descriptionKeyOf(
  domain: string,
  def: PatScopeDef,
  offersWrite: boolean,
): string | undefined {
  if (def.description !== undefined) return patScopeDescriptionKey(domain);
  return offersWrite ? undefined : PAT_SCOPE_READ_ONLY_DESCRIPTION_KEY;
}

export async function grantableScopes(
  scopes: PatScopeConfig,
  caller: Caller,
): Promise<readonly PatCreateFormScope[]> {
  const queries = await callableByToken(caller.registry.getAllQueryHandlers(), caller);
  const writes = await callableByToken(caller.registry.getAllWriteHandlers(), caller);
  return Object.entries(scopes).flatMap(([name, def]) => {
    const readQueries = matching(queries, def.read);
    const canRead = readQueries.length > 0 || matching(writes, def.read).length > 0;
    const canWrite = matching(writes, def.write ?? []).length > 0;
    const levels: PatCreateFormLevel[] = [
      ...(canRead ? [formLevel(name, def, "read")] : []),
      ...(canWrite ? [formLevel(name, def, "write")] : []),
    ];
    if (levels.length === 0) return [];
    const examples = readQueries.filter(([, handler]) => handler.schema.safeParse({}).success);
    const example = examples.find(([qn]) => /[:-]list$/.test(qn)) ?? examples[0];
    const descriptionKey = descriptionKeyOf(name, def, canWrite);
    return [
      {
        name,
        labelKey: patScopeLabelKey(name),
        ...(descriptionKey !== undefined && { descriptionKey }),
        levels,
        ...(example !== undefined && { exampleQuery: example[0] }),
      },
    ];
  });
}
