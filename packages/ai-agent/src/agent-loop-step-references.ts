import type { ChatResponse, ToolCall } from "@cosmicdrift/kumiko-ai-foundation";
import type { ToolDispatchDescriptor } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import type { AgentLoopDeps } from "./agent-loop.ts";
import { isProposalChange } from "./approval-requirement.ts";
import { bindStepReferences, hasCallReference, resolveCallReferences } from "./call-references.ts";
import { isRecordWithId } from "./record.ts";
import { AGENT_REASONS, type ToolTurnPayload } from "./types.ts";

export async function emitStepReferenceInvalid(
  deps: AgentLoopDeps,
  message: string,
): Promise<void> {
  await deps.emit({
    role: "assistant",
    kind: "error",
    payload: { kind: "error", reason: AGENT_REASONS.stepReferenceInvalid, message },
  });
}

/** Undefined when a referenced step that already ran returned no record id. */
export function resolveRanStepReferences<
  Call extends { readonly input: Readonly<Record<string, unknown>> },
>(
  calls: readonly Call[],
  runWrites: readonly ToolTurnPayload[],
  proposedIds: ReadonlySet<string>,
): Call[] | undefined {
  const recordIdByCallId = new Map<string, string>();
  for (const payload of runWrites) {
    if (payload.ok && isRecordWithId(payload.data)) {
      recordIdByCallId.set(payload.toolCallId, payload.data.id);
    }
  }
  const resolvedCalls: Call[] = [];
  for (const call of calls) {
    const resolved = resolveCallReferences(call.input, recordIdByCallId, proposedIds);
    if (!resolved.ok) return undefined;
    resolvedCalls.push({ ...call, input: resolved.input });
  }
  return resolvedCalls;
}

export const MISSING_RECORD_ID_MESSAGE =
  "A step referred to an earlier step that did not return a record id.";

/** The call with its bound references replaced by the record ids earlier steps wrote; undefined when one returned none. */
export function withResolvedStepReferences<
  Call extends { readonly input: Readonly<Record<string, unknown>> },
>(
  call: Call,
  boundInput: Readonly<Record<string, unknown>> | undefined,
  runWrites: readonly ToolTurnPayload[],
): Call | undefined {
  const resolved = resolveRanStepReferences(
    [{ ...call, input: boundInput ?? call.input }],
    runWrites,
    new Set(),
  );
  return resolved?.[0];
}

export type ImmediateBinding = {
  readonly calls: readonly (ToolCall & { readonly id: string })[];
  readonly inputs: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
};

/** Binds the step references of a round that holds no proposal; undefined when they are invalid. */
export function bindImmediateStepReferences(
  response: ChatResponse,
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
): ImmediateBinding | undefined {
  const calls = response.toolCalls.map((call) => ({ ...call, id: call.id ?? generateId() }));
  const ranFirstCalls = calls.filter((call) => isProposalChange(dispatchTable.get(call.name)));
  if (!hasCallReference(ranFirstCalls.map((call) => call.input))) {
    return { calls, inputs: new Map() };
  }
  const ranFirstIds = new Set(ranFirstCalls.map((call) => call.id));
  const binding = bindStepReferences(
    calls.map((call) => ({ toolCallId: call.id, input: call.input })),
    new Set(),
    ranFirstIds,
  );
  return binding.ok ? { calls, inputs: binding.inputs } : undefined;
}
