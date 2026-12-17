import { createContext } from "react";

/** Set by the native app: formats the clock time of an old answer. Absent on the web, which keeps its error banner. */
export const StaleNoticeContext = createContext<((answeredAtMs: number) => string) | undefined>(
  undefined,
);
