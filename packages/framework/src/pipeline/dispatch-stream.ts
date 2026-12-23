import type { StreamHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import { accessInvalidationCredentialFor } from "../api/sse-broker.ts";
import { scheduleTokenExpiry } from "../api/token-expiry-timer.ts";
import { hasAccess } from "../engine/access.ts";
import { tenantOverrideDenied } from "../engine/cross-tenant.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { UnauthenticatedError } from "../errors/classes.ts";
import { AccessDeniedError, NotFoundError, validationErrorFromZod } from "../errors/index.ts";
import { memberResolutionReadOnlyDenied } from "../errors/member-resolution.ts";
import { assertNoSecretLeak } from "../secrets/leak-guard.ts";
import type { DispatchContext } from "./dispatch-context.ts";
import { isMemberResolutionPrincipal } from "./dispatch-context-helpers.ts";
import { dispatchRowLevelSecurityScope, streamInDispatchScope } from "./dispatch-scope.ts";
import { ensureFeatureEnabled } from "./feature-gate.ts";
import { handlerAccessError } from "./handler-access-error.ts";
import { buildHandlerContext } from "./handler-context.ts";
import { runStreamInstrumented } from "./handler-instrumentation.ts";
import { enforceRateLimit } from "./handler-rate-limits.ts";
import type { WriteOrigin } from "./write-origin.ts";

export type StreamOptions = {
  /** JWT exp (epoch seconds) the stream was opened with; the stream ends when it passes. */
  readonly tokenExpiresAtSec?: number | undefined;
};

// Standalone stream execution — used by the public dispatcher.stream().
// Chunk-by-chunk analog of executeQuery: same gate order (feature → rate-
// limit → access → validation → handler), but yields incrementally instead
// of returning a single response. streamHandler never entity-maps (unlike
// write/queryHandler — see feature-entity-handlers.ts), so there's no
// field-access filter or postQuery-hook stage to run here.
export async function* executeStream(
  ctx: DispatchContext,
  type: string,
  payload: unknown,
  user: SessionUser,
  origin: WriteOrigin,
  options?: StreamOptions,
): AsyncGenerator<unknown> {
  const scope = dispatchRowLevelSecurityScope(ctx.registry, [type], user);
  yield* streamInDispatchScope(
    scope,
    runStreamInstrumented(ctx, type, user, () =>
      executeStreamInner(ctx, type, payload, user, origin, options),
    ),
  );
}

// Every check before the handler may produce a chunk; returns the validated payload.
async function passStreamGates(
  ctx: DispatchContext,
  handler: StreamHandlerDef,
  type: string,
  payload: unknown,
  user: SessionUser,
): Promise<unknown> {
  // A resolved member principal (ctx.dispatch.queryAsMember) is read-only — streams
  // are excluded the same way executeWriteInner excludes writes.
  if (isMemberResolutionPrincipal(user)) {
    throw memberResolutionReadOnlyDenied();
  }

  await ensureFeatureEnabled(ctx, type, user.tenantId);

  await enforceRateLimit(ctx, {
    handlerName: type,
    user,
    rateLimit: handler.rateLimit,
    isSystemScope: ctx.registry.isHandlerSystemScoped(type),
  });

  if (!hasAccess(user, handler.access)) {
    throw handlerAccessError(user, type);
  }

  const parsed = handler.schema.safeParse(payload);
  if (!parsed.success) {
    throw validationErrorFromZod(parsed.error);
  }

  const overrideDenied = tenantOverrideDenied(user, parsed.data);
  if (overrideDenied) throw overrideDenied;
  return parsed.data;
}

async function* executeStreamInner(
  ctx: DispatchContext,
  type: string,
  payload: unknown,
  user: SessionUser,
  origin: WriteOrigin,
  options: StreamOptions | undefined,
): AsyncGenerator<unknown> {
  const handler = ctx.registry.getStreamHandler(type);
  if (!handler) throw new NotFoundError("handler", type);
  const input = await passStreamGates(ctx, handler, type, payload, user);

  // Idle (heartbeat-only) streams must also cut on access revoke or token expiry — race each
  // pull against `ended` instead of a post-chunk boolean.
  const { promise: ended, resolve: end } = Promise.withResolvers<"revoked" | "expired">();
  const unsubscribeAccessInvalidation = ctx.sseBroker?.subscribeAccessInvalidation(
    user.id,
    () => end("revoked"),
    accessInvalidationCredentialFor(user),
  );
  const expiryTimer = scheduleTokenExpiry(options?.tokenExpiresAtSec, () => end("expired"));

  let iterator: AsyncIterator<unknown> | undefined;
  // When access is revoked mid-pull, `iterator.next()` is still in flight.
  // Awaiting `iterator.return()` in that state deadlocks async generators in
  // Bun (overlapping next+return). Track abandonment so finally skips the
  // await; close is fire-and-forget instead.
  let abandonedForInvalidation = false;
  try {
    const handlerContext = await buildHandlerContext(ctx, type, user, origin);
    const chunks = handler.handler({ type, payload: input, user }, handlerContext);
    iterator = chunks[Symbol.asyncIterator]();

    while (true) {
      const nextPull = iterator.next();
      const outcome = await Promise.race([
        nextPull.then((result) => ({ kind: "chunk" as const, result })),
        ended.then((reason) => ({ kind: "ended" as const, reason })),
      ]);
      if (outcome.kind === "ended") {
        abandonedForInvalidation = true;
        void nextPull.catch(() => {});
        void iterator.return?.(undefined)?.then(undefined, () => {});
        // An expired token is a lapsed session (401, so clients show the
        // session-end hint); revocation is a permission change (403).
        if (outcome.reason === "expired") {
          throw new UnauthenticatedError({
            message: `token expired mid-stream for ${type}`,
            details: { handler: type, reason: outcome.reason },
          });
        }
        throw new AccessDeniedError({
          message: `access revoked mid-stream for ${type}`,
          details: { handler: type },
        });
      }
      if (outcome.result.done) break;
      await ensureFeatureEnabled(ctx, type, user.tenantId);
      assertNoSecretLeak(outcome.result.value);
      yield outcome.result.value;
    }
  } finally {
    unsubscribeAccessInvalidation?.();
    clearTimeout(expiryTimer);
    // Close the generator so cleanup runs; skip awaiting return() after
    // access-revoke abandonment — overlapping next()+return() can deadlock.
    if (iterator !== undefined && !abandonedForInvalidation) {
      await iterator.return?.(undefined);
    }
  }
}
