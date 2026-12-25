// @runtime client
import type { AgentTurn } from "../types.ts";

export type HandsFreeAnswer = { readonly turnId: string; readonly text: string };

/** Newest assistant text turn, which hands-free mode reads aloud; null when there is none. */
export function lastAssistantAnswer(turns: readonly AgentTurn[]): HandsFreeAnswer | null {
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index];
    if (turn?.role === "assistant" && turn.payload.kind === "text") {
      return { turnId: turn.id, text: turn.payload.text };
    }
  }
  return null;
}
