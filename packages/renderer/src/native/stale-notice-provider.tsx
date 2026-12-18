import type { ReactNode } from "react";
import { StaleNoticeContext, type StaleStamp } from "../app/stale-notice-context.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";

/** Lets query banners say "no connection, as of 8:12" (or with the day, once it is older than today) in the app's locale. */
export function StaleNoticeProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const { formatClock, formatMedium } = useNativeDashboardFormats();
  const stampOf = (answeredAtMs: number): StaleStamp => {
    const day = formatMedium(answeredAtMs);
    return {
      time: formatClock(answeredAtMs),
      day: day === formatMedium(Date.now()) ? undefined : day,
    };
  };
  return <StaleNoticeContext value={stampOf}>{children}</StaleNoticeContext>;
}
