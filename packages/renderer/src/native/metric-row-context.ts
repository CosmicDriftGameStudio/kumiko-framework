import { createContext } from "react";

/** Set inside a form on iOS: the system lists figures there as rows of a group, not as tiles. */
export const MetricRowContext = createContext(false);
