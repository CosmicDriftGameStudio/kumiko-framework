import { createContext, type ReactNode } from "react";
import type { ArrangeApi } from "../app/arrange-context.tsx";
import type { NavApi } from "../app/nav.tsx";
import type { ListRowViewModel } from "../headless/index.ts";
import type { DataTableRowAction } from "../primitives.tsx";
import type { SheetStack } from "./sheet-stack.ts";
import type { NativeToneName } from "./tone-colors.ts";

export type RowDetailEntry = {
  /** Names the page this one was opened from; a tap returns there. */
  readonly leadsBack?: boolean;
  readonly field: string;
  readonly label: string;
  readonly value: string;
  readonly tone: NativeToneName | undefined;
  readonly fileIds?: readonly string[];
  /** `tel:` target of a column drawn with the `phone` format; the line then dials on a tap. */
  readonly contactHref?: string;
};

export type RowDetail = {
  readonly title: string;
  readonly row: ListRowViewModel;
  readonly entries: readonly RowDetailEntry[];
  readonly actions: readonly DataTableRowAction[];
  /** Where the row was opened: its navigation, and the sheets its actions open there. */
  readonly origin?: { readonly nav: NavApi | undefined; readonly sheets: SheetStack | undefined };
  readonly status?: { readonly text: string; readonly tone: NativeToneName | undefined };
  readonly link?: {
    readonly title: string;
    readonly detail: string;
    readonly tone: NativeToneName | undefined;
    readonly icon: string | undefined;
    readonly open: () => void;
  };
  readonly related?: {
    readonly title: string | undefined;
    readonly content: () => ReactNode;
    readonly add: DataTableRowAction | undefined;
    /** The list's own opener: the page is drawn outside it. */
    readonly openDetail: (detail: RowDetail) => void;
    /** Set when the sub-rows can be arranged; the page is drawn outside the list's own context. */
    readonly arrange?: ArrangeApi | undefined;
  };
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

/** True in a list whose rows have a detail page of their own: a tap opens that page, not one drawn from the row. */
export const RowsOpenOwnPageContext = createContext(false);

/** Title of the row whose opened content holds this list; the detail page of a row in there names it. */
export const ExpandedParentContext = createContext<string | undefined>(undefined);
