import type { DbTx } from "../db/connection.ts";
import type {
  BeforeTransactionContext,
  HandlerContext,
  ReservationContext,
  SessionUser,
} from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";
import { resolveAuthClaimsFn } from "./auth-claims-context.ts";
import { buildContextServices } from "./context-services.ts";
import type { DispatchContext } from "./dispatch-context.ts";
import { isMemberResolutionPrincipal } from "./dispatch-context-helpers.ts";
import type { AfterCommitHook } from "./dispatcher-utils.ts";
import { buildAuthFacet } from "./handler-context-auth.ts";
import {
  buildConfigFacet,
  resolveHandlerLocale,
  resolveHandlerTz,
} from "./handler-context-config.ts";
import { buildFileFragment, buildHandlerDbFacet, buildWriteTarget } from "./handler-context-db.ts";
import { buildDispatchFacet, createCommitSinks } from "./handler-context-dispatch.ts";
import { buildEventStoreFacet } from "./handler-context-events.ts";
import { applyMemberResolutionReadOnly } from "./handler-context-member-resolution.ts";
import { buildNotifyFacet } from "./handler-context-notify.ts";
import { buildObservabilityFacet } from "./handler-context-observability.ts";
import {
  denyEventStoreSurfaces,
  denyTransactionBoundSurfaces,
  withoutTransactionDenied,
} from "./handler-context-phase-denials.ts";
import { buildHandlerProjectionReader } from "./handler-context-projection.ts";
import { buildHandlerProjectionProgress } from "./handler-context-projection-progress.ts";
import {
  buildLifecycleSignal,
  buildPreSave,
  buildRuntimeServices,
  resolveHandlerContextScope,
} from "./handler-context-scope.ts";
import { resolveVisitorKey } from "./handler-context-visitor-key.ts";
import type { WriteOrigin } from "./write-origin.ts";

export type HandlerPhase = "handler" | "reservation" | "beforeTransaction";

/**
 * inTransaction: ctx.dispatch.write joins the open transaction. withoutTransaction: it runs as its own
 * command, and writes through ctx.db or the event store are denied. postCommit: afterCommit hooks, which may write.
 */
export type HandlerTransactionScope = "inTransaction" | "withoutTransaction" | "postCommit";

export type BuildHandlerContextOptions = {
  tx?: DbTx;
  afterCommitHooks?: AfterCommitHook[];
  includeDeleted?: boolean;
  onlyDeleted?: boolean;
  transactionScope?: HandlerTransactionScope;
  /** Lets ctx.notify inside a nested query wait for the outer write's commit; nothing else may use it. */
  outerNotifySink?: AfterCommitHook[];
  phase?: HandlerPhase;
};

type PhaseOptions<TPhase extends HandlerPhase> = BuildHandlerContextOptions & { phase: TPhase };

export function buildHandlerContext(
  ctx: DispatchContext,
  type: string,
  user: SessionUser,
  origin: WriteOrigin,
  options: PhaseOptions<"reservation">,
): Promise<ReservationContext>;
export function buildHandlerContext(
  ctx: DispatchContext,
  type: string,
  user: SessionUser,
  origin: WriteOrigin,
  options: PhaseOptions<"beforeTransaction">,
): Promise<BeforeTransactionContext>;
export function buildHandlerContext(
  ctx: DispatchContext,
  type: string,
  user: SessionUser,
  origin: WriteOrigin,
  options?: BuildHandlerContextOptions,
): Promise<HandlerContext>;
export async function buildHandlerContext(
  ctx: DispatchContext,
  type: string,
  user: SessionUser,
  origin: WriteOrigin,
  options: BuildHandlerContextOptions = {},
): Promise<HandlerContext | ReservationContext | BeforeTransactionContext> {
  const { tx, afterCommitHooks, outerNotifySink, phase = "handler" } = options;
  const transactionScope =
    options.transactionScope ?? (tx ? "inTransaction" : "withoutTransaction");
  const scope = resolveHandlerContextScope({ ctx, type, user, origin, tx, transactionScope });
  const sinks = createCommitSinks(afterCommitHooks, transactionScope, outerNotifySink);

  const { fragment: dbHandles, db, exposedDb, outsideTxSource } = buildHandlerDbFacet(scope);
  const { notify, factoryServices } = buildNotifyFacet(scope, sinks, outsideTxSource);
  const { config, configFor } = buildConfigFacet(scope, db);
  const { auth, hasFeature, queryAsMember } = buildAuthFacet(scope, resolveAuthClaimsFn);
  const { events } = buildEventStoreFacet(scope);
  const { dispatch, commitHooks } = buildDispatchFacet(scope, sinks, {
    queryAsMember,
    queryProjection: buildHandlerProjectionReader(scope),
    projectionProgress: buildHandlerProjectionProgress(scope),
  });
  const writeTarget = buildWriteTarget(scope, exposedDb, phase === "beforeTransaction");
  const tz = await resolveHandlerTz(scope, config);
  const visitorKey = resolveVisitorKey(scope, tz.now());
  const payloadDigest = scope.context._rateLimitPayloadDigest;

  // preSave hooks must see the restricted context, which exists only after this object does.
  let finalContext: HandlerContext | undefined;
  const runPreSave = buildPreSave(scope, () => {
    if (finalContext) return finalContext;
    throw new InternalError({
      message: "lifecycle.runPreSave called before the context was built",
    });
  });

  const handlerContext = {
    registry: scope.registry,
    user,
    tz,
    locale: resolveHandlerLocale(scope),
    ...(scope.context.accountSecurityUrl && {
      accountSecurityUrl: scope.context.accountSecurityUrl,
    }),
    ...dbHandles,
    ...buildObservabilityFacet(scope),
    dispatch,
    events,
    auth,
    hasFeature,
    services: buildContextServices(scope.context, {
      ...buildFileFragment(scope, db),
      ...buildRuntimeServices(scope, sinks.notifyCommitSink),
      ...factoryServices,
    }),
    lifecycle: {
      ...(runPreSave && { runPreSave }),
      ...commitHooks,
      ...buildLifecycleSignal(scope),
    },
    tenants: {
      ...(configFor && { config: configFor }),
      ...(writeTarget && { writeTarget }),
    },
    ...(config && { config }),
    ...(notify && { notify }),
    ...(visitorKey !== undefined && { visitorKey }),
    ...(payloadDigest && { rateLimitDigest: createHandlerBoundDigest(payloadDigest, type) }),
    ...(options.includeDeleted && { includeDeleted: true }),
    ...(options.onlyDeleted && { onlyDeleted: true }),
  } as HandlerContext; // @cast-boundary engine-bridge

  finalContext = restrictToPhase(handlerContext, phase, transactionScope);
  return finalContext;
}

function restrictToPhase(
  full: HandlerContext,
  phase: HandlerPhase,
  transactionScope: HandlerTransactionScope,
): HandlerContext {
  let context = full;
  if (transactionScope === "withoutTransaction") {
    context = denyEventStoreSurfaces(context, withoutTransactionDenied);
  }
  if (isMemberResolutionPrincipal(full.user)) context = applyMemberResolutionReadOnly(context);
  if (phase !== "handler") context = denyTransactionBoundSurfaces(context);
  return context;
}

/** Bound to the handler's name, so no handler can reproduce the digests of the payload rate limits. */
export function createHandlerBoundDigest(
  digest: (value: string) => string,
  handlerName: string,
): (value: string) => string {
  return (value) => digest(`handler:${handlerName}:${value}`);
}
