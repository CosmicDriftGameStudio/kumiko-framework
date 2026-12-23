import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { DbRow, DbTx } from "../db/connection.ts";
import { isAnsweredListAggregate } from "../db/list-aggregate-labels.ts";
import { hasAccess } from "../engine/access.ts";
import { tenantOverrideDenied } from "../engine/cross-tenant.ts";
import { filterReadFields } from "../engine/field-access.ts";
import type { HandlerContext, SessionUser } from "../engine/types/index.ts";

import {
  AccessDeniedError,
  FrameworkReasons,
  NotFoundError,
  ValidationError,
  validationErrorFromZod,
} from "../errors/index.ts";
import { reraiseAsKumikoError } from "../errors/write-error-info.ts";
import { assertNoSecretLeak } from "../secrets/leak-guard.ts";
import type { DispatchContext } from "./dispatch-context.ts";
import { isMemberResolutionPrincipal } from "./dispatch-context-helpers.ts";
import { runInDispatchScope } from "./dispatch-scope.ts";
import { type AfterCommitHook, isFailedWriteResult } from "./dispatcher-utils.ts";
import { ensureFeatureEnabled } from "./feature-gate.ts";
import { handlerAccessError } from "./handler-access-error.ts";
import { buildHandlerContext } from "./handler-context.ts";
import { runHandlerInstrumented } from "./handler-instrumentation.ts";
import { enforcePayloadRateLimits, enforceRateLimit } from "./handler-rate-limits.ts";
import { runInMemberReadOnlyTransaction } from "./member-read-only-transaction.ts";
import type { WriteOrigin } from "./write-origin.ts";

type QueryCall = {
  readonly ctx: DispatchContext;
  readonly type: string;
  readonly payload: unknown;
  readonly user: SessionUser;
  readonly origin: WriteOrigin;
  readonly tx: DbTx | undefined;
  readonly outerNotifySink: AfterCommitHook[] | undefined;
};

// Standalone query execution — used by the public dispatcher.query() and
// by ctx.dispatch.query/ctx.dispatch.queryAs inside handlers. Runs the handler, applies
// field-level read filters for the given user, logs the event.
export async function executeQuery(
  ctx: DispatchContext,
  type: string,
  payload: unknown,
  user: SessionUser,
  origin: WriteOrigin,
  tx?: DbTx,
  outerNotifySink?: AfterCommitHook[],
): Promise<unknown> {
  const call = { ctx, type, payload, user, origin, tx, outerNotifySink };
  return runInDispatchScope(ctx.registry, [type], user, () =>
    runHandlerInstrumented(ctx, { type, operation: "query", user }, () => executeQueryInner(call)),
  );
}

async function executeQueryInner(call: QueryCall): Promise<unknown> {
  const { ctx, type, user, tx, outerNotifySink } = call;
  const handler = ctx.registry.getQueryHandler(type);
  if (!handler) throw new NotFoundError("handler", type);

  const parsedPayload = await passQueryGates(call, handler);
  const trash = readTrashScope(parsedPayload);
  const query = { handler, parsedPayload };

  // A resolved member (ctx.dispatch.queryAsMember) runs in a Postgres READ ONLY transaction, not just the ctx surface below.
  return isMemberResolutionPrincipal(user)
    ? runInMemberReadOnlyTransaction(ctx, tx, (readOnlyTx) =>
        runQueryHandler(call, query, { tx: readOnlyTx, ...trash }),
      )
    : runQueryHandler(call, query, { tx, ...trash, outerNotifySink });
}

// Order: feature gate → rate limit → access → validation → payload rate limits.
async function passQueryGates(
  { ctx, type, payload, user }: QueryCall,
  handler: QueryHandlerDef,
): Promise<unknown> {
  // Feature-toggle gate runs BEFORE rate-limit on purpose: calls to a
  // disabled feature must not consume the rate-limit quota — the call
  // never happened from the feature's perspective.
  await ensureFeatureEnabled(ctx, type, user.tenantId);

  // Rate-limit gate runs BEFORE access-check on purpose: anonymous /
  // unauthorized callers must hit the cap too (otherwise the limit
  // would be a free probe-detector for valid credentials). The
  // resolver throws RateLimitError which the dispatcher's outer
  // wrapper turns into a 429 response. Apps that don't use L3 pay zero
  // cost for non-systemScope handlers with no rateLimit declared;
  // systemScope handlers pay one isHandlerSystemScoped lookup to check
  // whether the default per-tenant limit applies.
  await enforceRateLimit(ctx, {
    handlerName: type,
    user,
    rateLimit: handler.rateLimit,
    isSystemScope: ctx.registry.isHandlerSystemScoped(type),
  });

  // Default-deny: missing access rule is treated as "no one has access".
  // The registry boot-validator refuses to register handlers without one,
  // so in normal boots this branch shouldn't fire — the guard is belt-and-
  // suspenders in case a handler sneaks through (e.g. runtime injection).
  if (!hasAccess(user, handler.access)) {
    throw handlerAccessError(user, type);
  }

  const parsed = handler.schema.safeParse(payload);
  if (!parsed.success) {
    throw validationErrorFromZod(parsed.error);
  }

  const overrideDenied = tenantOverrideDenied(user, parsed.data);
  if (overrideDenied) throw overrideDenied;

  await enforcePayloadRateLimits(ctx, {
    handlerName: type,
    user,
    limits: handler.additionalRateLimits,
    payload: parsed.data,
  });
  return parsed.data;
}

// Trash opt-in rides the validated query payload: only the entity-list
// schema (and custom query schemas that opt in) carries `includeDeleted`,
// so other handlers never see the flag. Visibility filters still apply
// downstream (see HandlerContext.includeDeleted) — safe from raw input.
function readTrashScope(parsedPayload: unknown) {
  const includeDeleted = propertyOf(parsedPayload, "includeDeleted") === true;
  const onlyDeleted = propertyOf(parsedPayload, "onlyDeleted") === true;
  if (includeDeleted && onlyDeleted) {
    throw new ValidationError({
      fields: [
        {
          path: "onlyDeleted",
          code: "conflicts_with_include_deleted",
          i18nKey: "errors.validation.onlyDeleted",
        },
      ],
    });
  }
  return { includeDeleted, onlyDeleted };
}

async function runQueryHandler(
  { ctx, type, user, origin }: QueryCall,
  {
    handler,
    parsedPayload,
  }: { readonly handler: QueryHandlerDef; readonly parsedPayload: unknown },
  contextOptions: {
    readonly tx: DbTx | undefined;
    readonly includeDeleted: boolean;
    readonly onlyDeleted: boolean;
    readonly outerNotifySink?: AfterCommitHook[] | undefined;
  },
): Promise<unknown> {
  const { registry } = ctx;
  const handlerContext = await buildHandlerContext(ctx, type, user, origin, contextOptions);
  const answer = await handler.handler({ type, payload: parsedPayload, user }, handlerContext);
  // A query answers with its value; a returned failure takes the same path as a thrown error.
  if (isFailedWriteResult(answer)) throw reraiseAsKumikoError(answer.error);

  // postQuery hooks run BEFORE field-access filtering so they see raw data and can
  // merge custom fields, computed counts, tags, and similar values. Each hook is
  // responsible for applying field access to values it adds; the filter below
  // only knows the entity's standard fields.
  const isAggregate = isAnsweredListAggregate(answer);
  const entityName = registry.getHandlerEntity(type);
  let result = await applyPostQueryHooks(
    { registry, type, entityName, handlerContext },
    { result: answer, isAggregate },
  );

  // Field-level read filter: the handler's mapped entity, or the entity it declares as resultEntity.
  // entityName alone still feeds the hooks above.
  const filterEntityName = entityName ?? handler.resultEntity;
  const entity = filterEntityName ? registry.getEntity(filterEntityName) : undefined;
  if (entity && !isAggregate) result = filterResultFields(entity, result, user);

  // Response-guard: fail the request if a handler accidentally included
  // a Secret<> branded value in its return. Must run AFTER field-access
  // filtering so a legitimately stripped secret doesn't false-positive.
  assertNoSecretLeak(result);
  return result;
}

// Two hook scopes run in this order:
//   1. Handler-keyed hooks via r.hook({ type: "postQuery", target: "ns:query:list", handler })
//      — run only for that handler, including entity-less queries like "ns:dashboard"
//   2. Entity-keyed hooks via r.entityHook("postQuery", "property", fn)
//      — run for all query handlers of the entity
async function applyPostQueryHooks(
  {
    registry,
    type,
    entityName,
    handlerContext,
  }: {
    readonly registry: DispatchContext["registry"];
    readonly type: string;
    readonly entityName: string | undefined;
    readonly handlerContext: HandlerContext;
  },
  { result, isAggregate }: { readonly result: unknown; readonly isAggregate: boolean },
): Promise<unknown> {
  const hooks = [
    ...registry.getPostQueryHooks(type),
    ...(entityName ? registry.getEntityPostQueryHooks(entityName) : []),
  ];
  if (hooks.length === 0) return result;
  // Aggregate groups are not rows: their values are already read-gated and the hooks are row-shaped.
  if (isAggregate) {
    // Hooks may hide rows; counts over the unfiltered set would leak them, and hooks cannot run on groups.
    throw new AccessDeniedError({
      message: `aggregate on "${type}" is refused: postQuery hooks filter rows and cannot be applied to aggregate groups`,
      details: { reason: FrameworkReasons.fieldAccessDenied, handler: type },
    });
  }
  if (!result || typeof result !== "object") return result;

  const runHooks = async (initialRows: Record<string, unknown>[]) => {
    let rows = initialRows;
    for (const hook of hooks) {
      const out = await hook({ entityName, rows }, handlerContext);
      rows = [...out.rows];
    }
    return rows;
  };

  if (Array.isArray(result)) {
    return runHooks(result as Record<string, unknown>[]); // @cast-boundary engine-payload
  }
  if (isPlainObject(result) && Array.isArray(result["rows"])) {
    // @cast-boundary engine-payload
    const page = result as { rows: Record<string, unknown>[]; nextCursor: string | null };
    return { ...page, rows: await runHooks(page.rows) };
  }
  const rows = await runHooks([result as Record<string, unknown>]); // @cast-boundary engine-payload
  // A single-object result carries exactly one row through the hook
  // pipeline. Returning 0 rows (effect lost) or ≥2 rows (extras
  // dropped) cannot be represented in the single-object response —
  // surface it instead of silently falling back / truncating.
  if (rows.length !== 1) {
    throw new Error(
      `postQuery hook on single-object result for "${type}" must return exactly one row, got ${rows.length}`,
    );
  }
  return rows[0];
}

function filterResultFields(
  entity: EntityDefinition,
  result: unknown,
  user: SessionUser,
): unknown {
  if (!result || typeof result !== "object") return result;
  if (Array.isArray(result)) {
    return result.map((row: Record<string, unknown>) => filterReadFields(entity, row, user));
  }
  const resultAsDbRow = result as DbRow; // @cast-boundary engine-payload
  if (!Array.isArray(resultAsDbRow["rows"])) {
    return filterReadFields(entity, result as DbRow, user); // @cast-boundary engine-payload
  }
  // generic handler-result shape narrow
  const page = result as { rows: Record<string, unknown>[]; nextCursor: string | null }; // @cast-boundary engine-payload
  return { ...page, rows: page.rows.map((row) => filterReadFields(entity, row, user)) };
}
