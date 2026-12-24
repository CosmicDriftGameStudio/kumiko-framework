import { type ReactNode, useCallback } from "react";
import { type ActionNotice, ActionNoticeProvider } from "../app/client-actions.tsx";
import { useNativeToast } from "./toast.tsx";

/** Shows client-action outcomes as toasts; mount inside the NativeToastHost. */
export function NativeActionNotifier({ children }: { readonly children: ReactNode }): ReactNode {
  const toast = useNativeToast();
  const notify = useCallback(
    (notice: ActionNotice) =>
      toast({
        intent: notice.tone === "success" ? "success" : "error",
        title: notice.text,
        ...(notice.action !== undefined && { action: notice.action }),
      }),
    [toast],
  );
  return <ActionNoticeProvider notify={notify}>{children}</ActionNoticeProvider>;
}
