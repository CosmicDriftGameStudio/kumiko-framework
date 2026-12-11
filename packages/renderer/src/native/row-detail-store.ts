import { createContext } from "react";
import type { ListRowViewModel } from "../headless/index.ts";
import type { DataTableRowAction } from "../primitives.tsx";
import type { NativeToneName } from "./tone-colors.ts";

export type RowDetailEntry = {
  readonly field: string;
  readonly label: string;
  readonly value: string;
  readonly tone: NativeToneName | undefined;
  readonly fileIds?: readonly string[];
};

export type RowDetail = {
  readonly title: string;
  readonly row: ListRowViewModel;
  readonly entries: readonly RowDetailEntry[];
  readonly actions: readonly DataTableRowAction[];
};

export type RowDetailStore = {
  readonly put: (detail: RowDetail) => string;
  readonly get: (key: string) => RowDetail | undefined;
};

// Rows and action handlers are live objects, so the route carries only a key into this store.
// ponytail: entries live until the app closes; drop them with their route once that matters
export function createRowDetailStore(): RowDetailStore {
  const details = new Map<string, RowDetail>();
  let counter = 0;
  return {
    put: (detail) => {
      counter += 1;
      const key = `row-detail-${counter}`;
      details.set(key, detail);
      return key;
    },
    get: (key) => details.get(key),
  };
}

/** Set by the navigation: opens the detail page of a row. Absent outside a navigation, where rows keep their menu. */
export const RowDetailContext = createContext<((detail: RowDetail) => void) | undefined>(undefined);

/** True in an entity list whose entity has its own detail page: a tap opens that page, not one drawn from the row. */
export const RowsOpenOwnPageContext = createContext(false);
