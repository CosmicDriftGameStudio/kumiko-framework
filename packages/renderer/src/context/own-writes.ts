import { isUuid } from "@cosmicdrift/kumiko-types/identifiers";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { createStore, type Dispatcher } from "../headless/index.ts";

// Long enough for the signal of a write to come back, short enough that a later change by someone
// else to the same record counts as theirs.
export const OWN_WRITE_WINDOW_MS = 10_000;

// Which key names the written record differs per handler (id, incidentId, ids), so every top-level id
// counts. Only ids: a typed text or a password must not linger in a readable store.
function topLevelIds(value: unknown): readonly string[] {
  if (!isPlainObject(value)) return [];
  return Object.values(value).flat().filter(isUuid);
}

// `<feature>:write:<entity>:<verb>`; other names leave the entity unknown.
function writtenEntities(type: string): readonly string[] {
  const [, kind, entity, verb] = type.split(":");
  return kind === "write" && entity !== undefined && verb !== undefined ? [entity] : [];
}

/** Remembers successful writes for a moment, so lists can tell the user's own change from someone else's. */
export function withOwnWriteMemory(dispatcher: Dispatcher): Dispatcher {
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
    ownWrites: recent,
    write: async (type, payload, opts) => {
      const result = await dispatcher.write<never>(type, payload, opts);
      if (result.isSuccess) {
        remember([...writtenEntities(type), ...topLevelIds(payload), ...topLevelIds(result.data)]);
      }
      return result;
    },
    batch: async (commands, opts) => {
      const result = await dispatcher.batch(commands, opts);
      if (result.isSuccess) {
        const answers = result.results.map((slot) => (slot.isSuccess ? slot.data : undefined));
        const payloads = commands.map((command) => command.payload);
        remember([
          ...commands.flatMap((command) => writtenEntities(command.type)),
          ...[...payloads, ...answers].flatMap(topLevelIds),
        ]);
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
  };
}
