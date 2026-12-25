import { useEffect } from "react";
import { openedScreenOf, screenOpenOf } from "../lib/navigate-target.ts";
import { useAgentState } from "./agent-provider.tsx";
import { useAgentClientTools } from "./client-tools.ts";

/** Opens the page a navigate call of the running stream asked for; reloaded turns only show their row. */
export function useOpenStreamedNavigation(): void {
  const { streamedTurns, claimNavigation } = useAgentState();
  const { openScreen } = useAgentClientTools();
  // biome-ignore lint/plugin: browser navigation is a side effect of an arriving stream turn, no query/mutation equivalent
  useEffect(() => {
    for (const turn of streamedTurns) {
      if (turn.payload.kind !== "tool") continue;
      const opened = openedScreenOf(turn.payload);
      if (opened === undefined || !claimNavigation(turn.id)) continue;
      const { target, searchParams } = screenOpenOf(opened);
      openScreen(target, searchParams);
    }
  }, [streamedTurns, claimNavigation, openScreen]);
}
