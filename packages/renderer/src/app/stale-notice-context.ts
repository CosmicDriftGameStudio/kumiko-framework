import { createContext, type ReactNode } from "react";

/** Set by the native app: formats the clock time of an old answer. Absent on the web, which keeps its error banner. */
export const StaleNoticeContext = createContext<((answeredAtMs: number) => string) | undefined>(
  undefined,
);

/** Set by the iPhone system look: draws the offline notice as a grey line under the title instead of a banner with a button. */
export const OfflineLineContext = createContext<
  | ((args: {
      readonly answeredAt: number;
      readonly onRetry: () => void | Promise<void>;
    }) => ReactNode)
  | undefined
>(undefined);
