import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
export type GapCollector = {
  report(name: string): void;
  /** Sorted, stable between changes so it can back a useSyncExternalStore snapshot. */
  names(): readonly string[];
  reset(): void;
  subscribe(listener: () => void): () => void;
};

const NO_NAMES: readonly string[] = [];

export function createGapCollector(): GapCollector {
  const reported = new Set<string>();
  const listeners = new Set<() => void>();
  let snapshot: readonly string[] = NO_NAMES;
  const publish = (): void => {
    snapshot = [...reported].sort(compareByCodepoint);
    for (const listener of [...listeners]) listener();
  };
  return {
    report(name) {
      if (reported.has(name)) return;
      reported.add(name);
      publish();
    },
    names: () => snapshot,
    reset() {
      if (reported.size === 0) return;
      reported.clear();
      snapshot = NO_NAMES;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// One collector per opened screen, so the shell can read each screen's gaps on its own.
export type GapBoard = {
  collectorFor(screen: string): GapCollector;
  namesFor(screen: string): readonly string[];
  /** Fires with the screen key whenever one of its gap lists changed. */
  subscribe(listener: (screen: string) => void): () => void;
};

export function createGapBoard(): GapBoard {
  const collectors = new Map<string, GapCollector>();
  const listeners = new Set<(screen: string) => void>();
  const collectorFor = (screen: string): GapCollector => {
    const existing = collectors.get(screen);
    if (existing !== undefined) return existing;
    const created = createGapCollector();
    created.subscribe(() => {
      for (const listener of [...listeners]) listener(screen);
    });
    collectors.set(screen, created);
    return created;
  };
  return {
    collectorFor,
    namesFor: (screen) => collectorFor(screen).names(),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const GAP_LOG_MARKER = "KUMIKO_NATIVE_GAPS";

export function formatGapLine(screen: string, missing: readonly string[]): string {
  return `${GAP_LOG_MARKER} ${JSON.stringify({ screen, missing })}`;
}

/** React Native sets the global `__DEV__`; release builds and plain runtimes leave it false or unset. */
export function isDevelopmentBuild(): boolean {
  return Reflect.get(globalThis, "__DEV__") === true;
}
