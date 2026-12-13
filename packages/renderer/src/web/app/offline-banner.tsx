import type { ReactNode } from "react";
import { useDispatcherStatus, useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";

// navigator.onLine is not consulted: Chrome on macOS reports false behind VPNs and virtual
// adapters while every request succeeds. A real outage fails the next request.
export function OfflineBanner(): ReactNode {
  const t = useTranslation();
  const offline = useDispatcherStatus() === "offline";
  // The container stays mounted so screen readers announce the change.
  return (
    <div role="status" aria-live="polite">
      {offline && (
        // In the page flow above the shell; styles.css shrinks the viewport-fit shells by
        // --kumiko-offline-banner-height. Fixed height so portals resolve it in CSS alone.
        <div
          data-kumiko-offline-banner=""
          className={cn(
            "flex h-(--kumiko-offline-banner-height) items-center justify-center overflow-hidden",
            "border-b bg-background px-4 text-center text-xs leading-4 text-foreground sm:text-sm",
          )}
        >
          {t("kumiko.network.offline")}
        </div>
      )}
    </div>
  );
}
