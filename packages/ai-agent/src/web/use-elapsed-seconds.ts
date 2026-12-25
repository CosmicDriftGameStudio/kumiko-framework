import { useEffect, useState } from "react";

const ELAPSED_TICK_MS = 250;

export function formatElapsed(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Whole seconds since `running` turned true; keeps the last value after it turns false. */
export function useElapsedSeconds(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  // biome-ignore lint/plugin: the start must be taken at the transition to running; useNow returns the paused value on that first render, so the take would include idle time
  useEffect(() => {
    // skip: not running, the last take's length stays visible
    if (!running) return;
    const startedAt = Date.now();
    setSeconds(0);
    const timer = setInterval(
      () => setSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      ELAPSED_TICK_MS,
    );
    return () => clearInterval(timer);
  }, [running]);
  return seconds;
}
