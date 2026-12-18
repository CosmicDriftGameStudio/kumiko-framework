import { createContext } from "react";

/** `day` is set only when the answer is from an earlier calendar day than today, where a bare clock time would read as hours old. */
export type StaleStamp = { readonly time: string; readonly day: string | undefined };

/** Set by the native app: formats when an old answer was given. Absent on the web, which keeps its error banner. */
export const StaleNoticeContext = createContext<((answeredAtMs: number) => StaleStamp) | undefined>(
  undefined,
);
