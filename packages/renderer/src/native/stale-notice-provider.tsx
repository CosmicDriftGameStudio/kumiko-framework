import type { ReactNode } from "react";
import {
  OfflineLineContext,
  StaleNoticeContext,
  staleStampOf,
} from "../app/stale-notice-context.ts";
import { useNativeDashboardFormats } from "./dashboard-format.ts";
import { OfflineSubtitle } from "./dashboard-offline-notice.tsx";
import { isSystemLook } from "./system-look.ts";
import { useNativeTheme } from "./theme.tsx";

/** Lets query banners say "no connection, as of 8:12" in the app's locale; the iPhone system look says it as a grey line. */
export function StaleNoticeProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const formats = useNativeDashboardFormats();
  const systemLook = isSystemLook(useNativeTheme());
  return (
    <StaleNoticeContext value={(answeredAtMs) => staleStampOf(formats, answeredAtMs)}>
      <OfflineLineContext
        value={
          systemLook
            ? ({ answeredAt, onRetry }) => (
                <OfflineSubtitle answeredAt={answeredAt} onRetry={() => void onRetry()} />
              )
            : undefined
        }
      >
        {children}
      </OfflineLineContext>
    </StaleNoticeContext>
  );
}
