import {
  type AiCallSpendMeter,
  withAiCallSpendMeter,
} from "@cosmicdrift/kumiko-ai-foundation/ai-calls";
import type { ToolDispatcher } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteErrorInfo } from "@cosmicdrift/kumiko-framework/errors";
import { asHttpJsonValue } from "./http-json-value.ts";

// The agent's own rounds are not dispatched here, so they stay outside the scope and are not booked twice.
export function withAgentCapOnNestedAiCalls(
  inner: ToolDispatcher,
  meter: AiCallSpendMeter,
): ToolDispatcher {
  return {
    query: (type, payload, user) =>
      withAiCallSpendMeter(meter, () => inner.query(type, payload, user)),
    write: (type, payload, user, requestId) =>
      withAiCallSpendMeter(meter, () => inner.write(type, payload, user, requestId)),
  };
}

// ctx.locale of a tool handler reads the dispatched user's locale; the session's is the profile
// locale, not the language the user is using the app in.
export function withToolCallLocale(inner: ToolDispatcher, locale: string): ToolDispatcher {
  return {
    query: (type, payload, user) => inner.query(type, payload, { ...user, locale }),
    write: (type, payload, user, requestId) =>
      inner.write(type, payload, { ...user, locale }, requestId),
  };
}

/**
 * Adapts a handler's `HandlerContext` to the `ToolDispatcher` contract
 * `dispatchToolCall` consumes. `user` is always the real caller passed in by
 * the agent loop / approve handler — NEVER `createSystemUser`/a system query
 * here, that would drop the caller's identity and every tenant/ownership/
 * field-level check the write/query pipeline enforces for a normal request.
 *
 * The contract's `requestId` parameter is dropped: `HandlerContext.writeAs`
 * has no such parameter to forward it to (no Redis-backed idempotency
 * channel reachable from here). Double-execution of an approved write is
 * instead prevented one layer up, by the proposal-resolution guard (a
 * proposal can only ever be answered once — see feature.ts's approve
 * handler) rather than by a per-call idempotency key.
 */
export function createContextToolDispatcher(ctx: HandlerContext): ToolDispatcher {
  return {
    query: async (type, payload, user) =>
      asHttpJsonValue(await ctx.dispatch.queryAs(user, type, payload)),
    write: (type, payload, user) => ctx.dispatch.writeAs(user, type, payload),
  };
}

/** What the write handler itself returned, before `dispatchToolCall` reduces it to `{ id }` or an error message. */
export type CapturedWrite =
  | { readonly isSuccess: true; readonly data: unknown }
  | { readonly isSuccess: false; readonly error: WriteErrorInfo };

export type CapturingToolDispatcher = {
  readonly dispatcher: ToolDispatcher;
  readonly capturedWrite: () => CapturedWrite | undefined;
};

// One instance per tool call: a call that fails before its write (validation) must not
// inherit the previous call's result. Only `write` is captured; the detail re-read is a query.
export function createCapturingToolDispatcher(base: ToolDispatcher): CapturingToolDispatcher {
  let captured: CapturedWrite | undefined;
  return {
    dispatcher: {
      query: (type, payload, user) => base.query(type, payload, user),
      write: async (type, payload, user, requestId) => {
        const result = await base.write(type, payload, user, requestId);
        captured = result.isSuccess
          ? { isSuccess: true, data: result.data }
          : { isSuccess: false, error: result.error };
        return result;
      },
    },
    capturedWrite: () => captured,
  };
}
