// @runtime client
import type { AgentTurn } from "../types.ts";

const BUBBLE_PREVIEW_CHARS = 80;

/** Start of the newest assistant text turn, for the minimized bubble; null when there is none. */
export function latestAssistantPreview(turns: readonly AgentTurn[]): string | null {
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index];
    if (turn?.role === "assistant" && turn.payload.kind === "text") {
      const flat = turn.payload.text.replace(/\s+/g, " ").trim();
      if (flat.length === 0) return null;
      return flat.length > BUBBLE_PREVIEW_CHARS ? `${flat.slice(0, BUBBLE_PREVIEW_CHARS)}…` : flat;
    }
  }
  return null;
}
