import { createContext, type ReactNode } from "react";

/** `day` is set only when the answer is from an earlier calendar day than today, where a bare clock time would read as hours old. */
export type StaleStamp = { readonly time: string; readonly day: string | undefined };

export function staleStampOf(
  formats: {
    readonly formatClock: (ms: number) => string;
    readonly formatMedium: (ms: number) => string;
  },
  answeredAtMs: number,
): StaleStamp {
  const day = formats.formatMedium(answeredAtMs);
  return {
    time: formats.formatClock(answeredAtMs),
    day: day === formats.formatMedium(Date.now()) ? undefined : day,
  };
}

/** Set by the native app: formats when an old answer was given. Absent on the web, which keeps its error banner. */
export const StaleNoticeContext = createContext<((answeredAtMs: number) => StaleStamp) | undefined>(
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
