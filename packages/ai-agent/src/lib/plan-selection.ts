// @runtime client
import type { ProposedToolCall } from "../types.ts";

/** A high-risk step or a consequence confirmation keeps a multi-step plan on the all-or-nothing flow. */
export function blocksPlanSelection(call: ProposedToolCall): boolean {
  return call.risk === "high" || call.consequence !== undefined;
}

export function isPlanSelectable(calls: readonly ProposedToolCall[]): boolean {
  return calls.length > 1 && !calls.some(blocksPlanSelection);
}
