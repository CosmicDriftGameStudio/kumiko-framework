import { createContext, type ReactNode } from "react";

export type SheetHeaderStore = {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => ReactNode;
  readonly set: (node: ReactNode) => void;
};

// An external store, not navigation.setOptions: the form registers on every render and setOptions would re-render the navigator each time.
export function createSheetHeaderStore(): SheetHeaderStore {
  let current: ReactNode = null;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => current,
    set: (node) => {
      current = node;
      for (const listener of listeners) listener();
    },
  };
}

/** Set by a stack entry shown as a sheet: a form in it puts its main action into the header. */
export const SheetHeaderContext = createContext<SheetHeaderStore | undefined>(undefined);

/** True inside the header: buttons there are capsules. */
export const HeaderButtonContext = createContext(false);
