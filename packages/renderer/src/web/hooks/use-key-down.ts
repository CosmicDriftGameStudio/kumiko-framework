import { useEffect, useRef } from "react";

/**
 * Calls `handler` for every keydown on the window without a raw useEffect in app code (the
 * no-raw-hooks lint forbids those). The newest `handler` always runs, so an inline function
 * does not re-subscribe; only `enabled` toggles the listener.
 */
export function useKeyDown(
  handler: (event: KeyboardEvent) => void,
  options?: { readonly enabled?: boolean },
): void {
  const enabled = options?.enabled ?? true;
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });
  useEffect(() => {
    if (!enabled) return;
    const listener = (event: KeyboardEvent): void => handlerRef.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [enabled]);
}
