import { createContext, useContext } from "react";

// Set by the auth gate when it shows the login over a page the visitor opened (not the
// app root, not the login route), so a successful login must not navigate away from it.
const KeepOpenedPageContext = createContext(false);

export const KeepOpenedPageProvider = KeepOpenedPageContext.Provider;

export function useKeepOpenedPage(): boolean {
  return useContext(KeepOpenedPageContext);
}
