import { type HandlerContract, qualifiedNameOf } from "@cosmicdrift/kumiko-types/handler-contract";
import { useCallback } from "react";
import { useQueryHub } from "../context/dispatcher-context.tsx";

// For a custom panel whose write changes what a list on the same screen shows: the list's own
// query (any payload: page, sort, search) reloads, without SSE or polling.
export function useReloadQueries(): (target: string | HandlerContract) => Promise<void> {
  const hub = useQueryHub();
  return useCallback((target) => hub.reloadType(qualifiedNameOf(target)), [hub]);
}
