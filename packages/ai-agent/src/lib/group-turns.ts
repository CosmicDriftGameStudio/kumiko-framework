// @runtime client
import type { AgentTurn, AgentTurnRole } from "../types.ts";

export type TurnGroup = {
  readonly role: AgentTurnRole;
  readonly turns: readonly AgentTurn[];
};

type MutableTurnGroup = { readonly role: AgentTurnRole; readonly turns: AgentTurn[] };

/** Groups consecutive turns by role so the transcript shows one bubble
 *  cluster per exchange instead of one per turn — a single assistant reply
 *  is usually several turns (tool calls, then text). */
export function groupTurnsByRole(turns: readonly AgentTurn[]): readonly TurnGroup[] {
  const groups: MutableTurnGroup[] = [];
  for (const turn of turns) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.role === turn.role) {
      last.turns.push(turn);
    } else {
      groups.push({ role: turn.role, turns: [turn] });
    }
  }
  return groups;
}
