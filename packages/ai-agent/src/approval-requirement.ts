import type { ToolDispatchDescriptor } from "@cosmicdrift/kumiko-bundled-features/agent-tools";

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
