import { createContext } from "react";

/** True inside the detail column while the sidebar beside it is shown; false when there is no sidebar or it is folded away. */
export const SidebarVisibleContext = createContext(false);
