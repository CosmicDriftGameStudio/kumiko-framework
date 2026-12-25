// Hands items from a producer that must not be a generator frame (the agent
// loop runs inside an AsyncLocalStorage scope that a `yield` would lose) to a
// consumer generator. Typed as a plain AsyncGenerator instead of relying on
// ReadableStream being async-iterable, which only holds in Bun (not Metro/RN).

export type TurnQueue<T> = {
  readonly push: (item: T) => void;
  readonly close: () => void;
  readonly fail: (error: unknown) => void;
  /** Aborted when the consumer stops iterating (client disconnect), so the
   *  producer can stop before its next provider round. */
  readonly signal: AbortSignal;
  readonly drain: () => AsyncGenerator<T>;
};

export function createTurnQueue<T>(): TurnQueue<T> {
  const buffer: T[] = [];
  const abort = new AbortController();
  let done = false;
  let failure: { readonly error: unknown } | undefined;
  let wake: (() => void) | undefined;

  const notify = (): void => {
    wake?.();
    wake = undefined;
  };

  return {
    signal: abort.signal,
    push: (item) => {
      // skip: the consumer already left, nobody reads this item
      if (abort.signal.aborted) return;
      buffer.push(item);
      notify();
    },
    close: () => {
      done = true;
      notify();
    },
    fail: (error) => {
      failure = { error };
      done = true;
      notify();
    },
    drain: async function* () {
      try {
        while (true) {
          const next = buffer.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          if (failure) throw failure.error;
          // skip: producer finished and the buffer is drained
          if (done) return;
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      } finally {
        abort.abort();
      }
    },
  };
}
