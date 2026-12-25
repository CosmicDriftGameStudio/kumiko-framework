import type { ChatResponse } from "@cosmicdrift/kumiko-ai-foundation";

/** Provenance ids of the LLM call behind a result; absent when the provider
 *  runs outside the `withProvenance` decorator. */
export type AiCallRefs = {
  readonly callId?: string;
  readonly runId?: string;
  /** Prompt-store revision the system prompt came from; absent for config/code defaults. */
  readonly promptRevision?: number;
};

export function callRefsOf(response: ChatResponse): AiCallRefs {
  return {
    ...(response.callId !== undefined && { callId: response.callId }),
    ...(response.runId !== undefined && { runId: response.runId }),
  };
}
