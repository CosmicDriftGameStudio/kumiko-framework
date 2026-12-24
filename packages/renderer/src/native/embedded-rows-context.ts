import { createContext, useContext } from "react";

/** Set around the content of a plain ScrollView (the form): a list there draws its rows in a card instead of a virtualized list. */
export const EmbeddedRowsContext = createContext(false);

export function useEmbeddedRows(): boolean {
  return useContext(EmbeddedRowsContext);
}

/** Set around a list that sits inside the card of a detail page: no own card, no list title, compact rows. */
export const RelatedCardContext = createContext(false);

/** Set around the sub-rows that open right below their row in the same card: rows only, no list head. */
export const InlineRowsContext = createContext(false);
