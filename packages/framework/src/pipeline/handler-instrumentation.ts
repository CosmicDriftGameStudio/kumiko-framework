import { resolveAgentExposure } from "@cosmicdrift/kumiko-types/agent-exposure";
import type { AgentRisk } from "@cosmicdrift/kumiko-types/handlers";
import { runWithOrigin } from "../api/request-context-scopes.ts";
import type { Registry, SessionUser } from "../engine/types/index.ts";
import { observabilityContext } from "../observability/context.ts";
import { emitDispatcherError, emitDispatcherHandler } from "../observability/standard-metrics.ts";
import type { DispatchContext } from "./dispatch-context.ts";
import { dispatcherSpanAttributes, isFailedWriteResult } from "./dispatcher-utils.ts";

const HANDLER_SPAN = "kumiko.dispatcher.handler";

type HandlerCall = {
  readonly type: string;
  readonly operation: "query" | "write" | "stream";
  readonly user: SessionUser;
};

type HandlerOutcome = {
  readonly errorClass: string | undefined;
  readonly outcome?: "completed" | "aborted";
};

function spanOptionsOf({ registry }: DispatchContext, { type, operation, user }: HandlerCall) {
  const feature = registry.getHandlerFeature(type);
  return { attributes: dispatcherSpanAttributes(type, operation, user, feature) };
}

function entryHandlerRisk(registry: Registry, { type, operation }: HandlerCall): AgentRisk {
  // A stream cannot declare a risk, so irreversible writes inside it stay denied.
  if (operation === "stream") return "mid";
  const handler =
    operation === "write" ? registry.getWriteHandler(type) : registry.getQueryHandler(type);
  return resolveAgentExposure(handler ?? {}, operation).risk;
}

/** Everything written inside `run`, entity-executor writes included, is attributed to this handler. */
function runAsHandler<T>({ registry }: DispatchContext, call: HandlerCall, run: () => T): T {
  return runWithOrigin(
    {
      handler: call.type,
      feature: registry.getHandlerFeature(call.type),
      entryHandler: { qn: call.type, risk: entryHandlerRisk(registry, call) },
    },
    run,
  );
}

function errorClassOf(error: unknown): string {
  return error instanceof Error && error.name ? error.name : "UnknownError";
}

function reportOutcome(
  { meter }: DispatchContext,
  handler: string,
  startedAt: number,
  { errorClass, outcome }: HandlerOutcome,
): void {
  if (errorClass) emitDispatcherError(meter, { handler, errorClass });
  const seconds = (performance.now() - startedAt) / 1000;
  emitDispatcherHandler(meter, { handler, success: errorClass === undefined, outcome }, seconds);
}

/** Runs a query or write inside its span and reports duration and errors. */
export async function runHandlerInstrumented<T>(
  ctx: DispatchContext,
  call: HandlerCall,
  run: () => Promise<T>,
): Promise<T> {
  const startedAt = performance.now();
  let errorClass: string | undefined;
  try {
    return await ctx.tracer.withSpan(HANDLER_SPAN, spanOptionsOf(ctx, call), async (span) => {
      const result = await runAsHandler(ctx, call, run);
      // A write returns its failure instead of throwing; without this it would count as a success.
      if (call.operation === "write" && isFailedWriteResult(result)) {
        errorClass = result.error?.code ?? "UnknownError";
        span.setStatus("error", errorClass);
      }
      return result;
    });
  } catch (error) {
    errorClass = errorClassOf(error);
    throw error;
  } finally {
    reportOutcome(ctx, call.type, startedAt, { errorClass });
  }
}

/** The same for a stream, whose span has to stay open across every pull of the consumer. */
export async function* runStreamInstrumented<T>(
  ctx: DispatchContext,
  type: string,
  user: SessionUser,
  openStream: () => AsyncGenerator<T>,
): AsyncGenerator<T> {
  const call: HandlerCall = { type, operation: "stream", user };
  const startedAt = performance.now();
  const span = ctx.tracer.startSpan(HANDLER_SPAN, spanOptionsOf(ctx, call));
  const stream = openStream();
  // AsyncLocalStorage does not survive a generator suspension, so every pull enters both scopes anew.
  const inScope = <R>(pull: () => R): R =>
    runAsHandler(ctx, call, () => observabilityContext.run({ activeSpan: span }, pull));

  let errorClass: string | undefined;
  // A consumer that walks away (closed browser tab) ends the generator without an error.
  let outcome: "completed" | "aborted" = "aborted";
  const markFailed = (error: unknown): void => {
    errorClass = errorClassOf(error);
    span.setStatus("error", errorClass);
  };

  try {
    let next = await inScope(() => stream.next());
    while (!next.done) {
      yield next.value;
      next = await inScope(() => stream.next());
    }
    outcome = "completed";
    return next.value;
  } catch (error) {
    if (error instanceof Error) span.recordException(error);
    markFailed(error);
    throw error;
  } finally {
    try {
      await inScope(() => stream.return?.(undefined));
    } catch (closeError) {
      // The first error is the cause; one while closing must not replace it.
      if (errorClass === undefined) markFailed(closeError);
    }
    span.end();
    reportOutcome(ctx, type, startedAt, { errorClass, outcome });
  }
}
