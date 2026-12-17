import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { createStore, type Dispatcher, type Store } from "../headless/index.ts";

// Long enough for the signal of a write to come back, short enough that a later change by someone
// else to the same record counts as theirs.
export const OWN_WRITE_WINDOW_MS = 10_000;

export type OwnWrites = {
  /** Values this session just wrote or got back from a write; a record's id is among them. */
  readonly recent: Store<ReadonlySet<string>>;
  readonly dispatcher: Dispatcher;
};

// Which key names the written record differs per handler (id, incidentId, ids), so every top-level
// string counts. They are only ever compared with ids of rows.
function topLevelStrings(value: unknown): readonly string[] {
  if (!isPlainObject(value)) return [];
  return Object.values(value)
    .flat()
    .filter((entry) => typeof entry === "string");
}

/** Wraps the dispatcher so that a successful write is remembered for a moment. */
export function observeOwnWrites(dispatcher: Dispatcher): OwnWrites {
  const recent = createStore<ReadonlySet<string>>(new Set());
  const writesByValue = new Map<string, number>();
  const publish = (): void => recent.setState(new Set(writesByValue.keys()));

  function remember(values: readonly string[]): void {
    const written = new Set(values);
    // skip: nothing that could name a record
    if (written.size === 0) return;
    for (const value of written) writesByValue.set(value, (writesByValue.get(value) ?? 0) + 1);
    publish();
    setTimeout(() => {
      for (const value of written) {
        const left = (writesByValue.get(value) ?? 1) - 1;
        if (left === 0) writesByValue.delete(value);
        else writesByValue.set(value, left);
      }
      publish();
    }, OWN_WRITE_WINDOW_MS);
  }

  const { queryBatch } = dispatcher;
  return {
    recent,
    dispatcher: {
      write: async (type, payload, opts) => {
        const result = await dispatcher.write<never>(type, payload, opts);
        if (result.isSuccess) {
          remember([...topLevelStrings(payload), ...topLevelStrings(result.data)]);
        }
        return result;
      },
      batch: async (commands, opts) => {
        const result = await dispatcher.batch(commands, opts);
        if (result.isSuccess) {
          const answers = result.results.map((slot) => (slot.isSuccess ? slot.data : undefined));
          const payloads = commands.map((command) => command.payload);
          remember([...payloads, ...answers].flatMap(topLevelStrings));
        }
        return result;
      },
      query: (type, payload, opts) => dispatcher.query(type, payload, opts),
      ...(queryBatch !== undefined && {
        queryBatch: (queries, opts) => queryBatch.call(dispatcher, queries, opts),
      }),
      stream: (type, payload, opts) => dispatcher.stream(type, payload, opts),
      statusStore: dispatcher.statusStore,
      pendingWrites: () => dispatcher.pendingWrites(),
      pendingFiles: () => dispatcher.pendingFiles(),
    },
  };
}
