import { type ReactNode, useContext } from "react";
import type { DispatcherError, Translate } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { ErrorReference } from "./error-reference.tsx";
import { OfflineLineContext, StaleNoticeContext } from "./stale-notice-context.ts";
import { dispatcherErrorText } from "./write-failed-error.ts";

export function QueryLoadingBanner(): ReactNode {
  const { Banner } = usePrimitives();
  const t = useTranslation();
  return (
    <Banner padded variant="loading" testId="kumiko-screen-loading">
      {t("kumiko.widget.loading")}
    </Banner>
  );
}

export function QueryErrorBanner({
  error,
  translate,
  onRetry,
  answeredAt,
  padded = true,
}: {
  readonly error: DispatcherError;
  readonly translate: Translate;
  readonly onRetry: () => void | Promise<void>;
  /** Off where the host already insets its content, like the header of a native list. */
  readonly padded?: boolean;
  /** When the data still on screen was answered; with a network error the native app shows it as a calm offline line. */
  readonly answeredAt?: number | null | undefined;
}): ReactNode {
  const { Banner, Button } = usePrimitives();
  const t = useTranslation();
  const stampOf = useContext(StaleNoticeContext);
  const offlineLine = useContext(OfflineLineContext);
  const offlineSince =
    stampOf !== undefined && answeredAt != null && error.code === "network_error"
      ? stampOf(answeredAt)
      : undefined;
  if (offlineSince !== undefined && answeredAt != null && offlineLine !== undefined) {
    return offlineLine({ answeredAt, onRetry });
  }
  if (offlineSince !== undefined) {
    return (
      <Banner
        padded={padded}
        variant="hint"
        testId="kumiko-screen-offline"
        actions={
          <Button variant="secondary" size="sm" onClick={onRetry} testId="kumiko-screen-retry">
            {t("kumiko.actions.retry")}
          </Button>
        }
      >
        {offlineSince.day === undefined
          ? t("kumiko.native.stale.offlineAsOf", { time: offlineSince.time })
          : t("kumiko.native.stale.offlineAsOfDay", {
              day: offlineSince.day,
              time: offlineSince.time,
            })}
      </Banner>
    );
  }
  return (
    <Banner
      padded={padded}
      variant="error"
      testId="kumiko-screen-error"
      actions={
        <Button variant="secondary" size="sm" onClick={onRetry} testId="kumiko-screen-retry">
          {t("kumiko.actions.retry")}
        </Button>
      }
    >
      {dispatcherErrorText(error, translate)}
      <ErrorReference requestId={error.requestId} />
    </Banner>
  );
}
