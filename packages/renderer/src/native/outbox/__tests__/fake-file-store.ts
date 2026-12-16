import type { NativeFileStore } from "../../system-controls.ts";

export type FakeDisk = {
  readonly files: Map<string, string>;
  /** Every write and removal in order, e.g. "write:outbox-item-a.json". */
  readonly log: string[];
};

export function fakeDisk(): FakeDisk {
  return { files: new Map(), log: [] };
}

/** A new store object over the same disk stands for a restart of the app. */
export function fakeFileStore(disk: FakeDisk): NativeFileStore {
  return {
    readText: async (name) => disk.files.get(name),
    writeText: async (name, text) => {
      disk.log.push(`write:${name}`);
      disk.files.set(name, text);
    },
    importFile: async (name, sourceUri) => {
      disk.log.push(`import:${name}`);
      disk.files.set(name, `copy of ${sourceUri}`);
      return { uri: `file:///store/${name}`, name };
    },
    fileFor: async (name) =>
      disk.files.has(name) ? { uri: `file:///store/${name}`, name } : undefined,
    remove: async (name) => {
      disk.log.push(`remove:${name}`);
      disk.files.delete(name);
    },
    list: async () => [...disk.files.keys()],
  };
}

/** Timers that run only when the test says so. */
export function manualSchedule() {
  const pending = new Map<number, () => void>();
  const delays: number[] = [];
  let next = 0;
  return {
    delays,
    pendingCount: () => pending.size,
    schedule: (run: () => void, ms: number): (() => void) => {
      delays.push(ms);
      next += 1;
      const id = next;
      pending.set(id, run);
      return () => {
        pending.delete(id);
      };
    },
    fire: (): void => {
      const due = [...pending.values()];
      pending.clear();
      for (const run of due) run();
    },
  };
}
