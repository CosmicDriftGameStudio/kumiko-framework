import type { SheetProps } from "./sheet.tsx";

/** `formSubmit` is the caller's form context: the content renders under the host, which sits above that form. */
export type SheetEntry = SheetProps & {
  readonly insideSheet: boolean;
  readonly formSubmit?: (() => void) | undefined;
};

export type SheetStack = {
  readonly show: (id: string, entry: SheetEntry) => void;
  readonly hide: (id: string) => void;
  readonly update: (id: string, entry: SheetEntry) => void;
  readonly release: (id: string) => void;
  readonly get: (id: string) => SheetEntry | undefined;
  readonly subscribe: (id: string, listener: () => void) => () => void;
  readonly routesRemovedOutside: (stateIds: readonly string[]) => void;
  /** Hands the navigation the sheets it was not ready for before. */
  readonly applyPending: () => void;
  /** A page pushed over this stack's page shows its sheets until the returned function runs: iOS presents nothing from a covered page. */
  readonly coverWith: (page: CoveringPage) => () => void;
  /** The page on top: this stack's own, or the one that covers it. */
  readonly top: () => CoveringPage;
};

export type CoveringPage = {
  readonly stack: SheetStack;
  /** A sheet shown there closed; `byUser` is false when it closed itself after its work. */
  readonly onSheetClosed?: (byUser: boolean) => void;
};

/** Open sheets of one screen in stacking order; every change in one tick reaches `apply` as one step. `apply` returns whether the navigation took the step. */
export function createSheetStack(apply: (ids: readonly string[]) => boolean): SheetStack {
  const entries = new Map<string, SheetEntry>();
  const listeners = new Map<string, Set<() => void>>();
  let open: readonly string[] = [];
  let applied: readonly string[] = [];
  let flushQueued = false;
  let cover: CoveringPage | undefined;

  const notify = (id: string): void => {
    for (const listener of listeners.get(id) ?? []) listener();
  };
  const flush = (): void => {
    flushQueued = false;
    if (open.length === applied.length && open.every((id, index) => id === applied[index])) return;
    // A navigation that is not up yet takes nothing: the sheets stay "not shown" until it does.
    if (apply(open)) applied = open;
  };
  const scheduleFlush = (): void => {
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(flush);
  };

  const stack: SheetStack = {
    coverWith: (page) => {
      cover = page;
      return () => {
        if (cover === page) cover = undefined;
      };
    },
    top: () => {
      if (cover === undefined) return { stack };
      const above = cover.stack.top();
      return above.stack === cover.stack ? cover : above;
    },
    show: (id, entry) => {
      entries.set(id, entry);
      if (!open.includes(id)) {
        open = [...open, id];
        scheduleFlush();
      }
      notify(id);
    },
    hide: (id) => {
      const index = open.indexOf(id);
      if (index === -1) return;
      // Sheets above this one that are already up close with it; ones opened in this tick stay.
      const closedWith = open.slice(index + 1).filter((above) => applied.includes(above));
      // Never reached the navigation: nothing slides out, so nobody releases it.
      if (!applied.includes(id)) entries.delete(id);
      open = open.filter((other) => other !== id && !closedWith.includes(other));
      scheduleFlush();
      for (const above of closedWith) entries.get(above)?.onClose();
    },
    update: (id, entry) => {
      if (!entries.has(id)) return;
      entries.set(id, entry);
      notify(id);
    },
    release: (id) => {
      // The route of an earlier opening can finish sliding out after the same sheet opened again.
      if (!open.includes(id)) entries.delete(id);
    },
    applyPending: flush,
    get: (id) => entries.get(id),
    subscribe: (id, listener) => {
      const set = listeners.get(id) ?? new Set<() => void>();
      set.add(listener);
      listeners.set(id, set);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(id);
      };
    },
    routesRemovedOutside: (stateIds) => {
      const removed = applied.filter((id) => !stateIds.includes(id) && open.includes(id));
      if (removed.length === 0) return;
      open = open.filter((id) => !removed.includes(id));
      applied = applied.filter((id) => !removed.includes(id));
      for (const id of removed) entries.get(id)?.onClose();
    },
  };
  return stack;
}
