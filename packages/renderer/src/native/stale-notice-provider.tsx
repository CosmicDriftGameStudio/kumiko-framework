import type { ReactNode } from "react";
import { StaleNoticeContext } from "../app/stale-notice-context.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";

/** Lets query banners say "no connection, as of 8:12" in the app's locale. */
export function StaleNoticeProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const { formatClock } = useNativeDashboardFormats();
  return <StaleNoticeContext value={formatClock}>{children}</StaleNoticeContext>;
}
