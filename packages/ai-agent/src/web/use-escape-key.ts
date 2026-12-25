import { useEffect } from "react";

export function useEscapeKey(onEscape: () => void): void {
  // biome-ignore lint/plugin: window keydown listener for the lifetime of the caller, no framework key hook
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onEscape();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onEscape]);
}
