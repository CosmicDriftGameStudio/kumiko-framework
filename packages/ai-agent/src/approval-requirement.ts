import type { ToolDispatchDescriptor } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { AgentEffect, AgentRisk } from "@cosmicdrift/kumiko-framework/engine";
import type { AgentLoopDeps } from "./agent-loop.ts";
import { AGENT_REASONS, type AgentMode, type ProposedToolCall } from "./types.ts";

/** True for a descriptor that needs human approval (a proposal or an
 *  `always` rule) before it can dispatch: every write, and a query whose risk
 *  is above "low" because it can spend provider budget like a write.
 *  The exception is a low-risk write with effect "proposal": it only changes a
 *  suggestion a person still approves, so it runs at once. Boot already rejects
 *  that effect on any other risk; both are checked here as defense in depth. */
export function requiresApproval(descriptor: ToolDispatchDescriptor | undefined): boolean {
  if (descriptor?.kind !== "server") return false;
  if (descriptor.op === "write") return !isProposalChange(descriptor);
  return descriptor.op === "query" && descriptor.risk !== "low";
}

export function isProposalChange(descriptor: ToolDispatchDescriptor | undefined): boolean {
  return (
    descriptor?.kind === "server" &&
    descriptor.op === "write" &&
    descriptor.effect === "proposal" &&
    descriptor.risk === "low"
  );
}

export function alwaysRuleRefusal(handler: {
  readonly risk: AgentRisk;
  readonly effect?: AgentEffect | undefined;
}) {
  if (handler.risk === "high") return AGENT_REASONS.highRiskNoAlways;
  if (handler.effect === "outbound") return AGENT_REASONS.outboundNoAlways;
  return undefined;
}

// A consequence is declared per input, so a rule for its handler could later skip a public or paid step.
export function hasConsequence(call: ProposedToolCall): boolean {
  return call.consequence !== undefined;
}

/** Whether an "always" rule for this proposal would be saved and would then stop the asking. */
export function isAlwaysApprovable(
  mode: AgentMode,
  calls: readonly ProposedToolCall[],
  dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>,
  carriesAttachmentLabel: AgentLoopDeps["carriesAttachmentLabel"],
): boolean {
  if (mode !== "edit") return false;
  return calls.every((call) => {
    const descriptor = dispatchTable.get(call.toolName);
    if (descriptor === undefined || hasConsequence(call)) return false;
    // Such a call only works through the approve path, so no rule ever skips it.
    if (carriesAttachmentLabel?.({ id: call.toolCallId, name: call.toolName, input: call.input })) {
      return false;
    }
    if (descriptor.kind !== "server" || !requiresApproval(descriptor)) return true;
    const effect = descriptor.op === "write" ? descriptor.effect : undefined;
    return alwaysRuleRefusal({ risk: descriptor.risk, effect }) === undefined;
  });
}
