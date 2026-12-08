import { createContext } from "react";

/** Short id of the dashboard that is the app's start page; the status card follows the dashboard, not the page it is rendered on, so a dashboard rendered outside the start page shows it too. */
export const HomeDashboardContext = createContext<string | undefined>(undefined);
