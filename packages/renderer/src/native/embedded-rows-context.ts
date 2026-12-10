import { createContext, useContext } from "react";

/** Set around the content of a plain ScrollView (the form): a list there draws its rows in a card instead of a virtualized list. */
export const EmbeddedRowsContext = createContext(false);

export function useEmbeddedRows(): boolean {
  return useContext(EmbeddedRowsContext);
}
