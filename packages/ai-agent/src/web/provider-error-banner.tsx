import { useLocale, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import { useEffect, useState } from "react";
import { agentErrorText } from "../lib/reset-date-param.ts";

const COUNTDOWN_TICK_MS = 500;

/** Mount it keyed by the failed turn, so the countdown restarts with every new failure. */
export function ProviderErrorBanner({
  error,
  causeShownInTurn,
  retryAfterSeconds,
  onRetry,
}: {
  readonly error: DispatcherError;
  /** The failed turn already names the cause, so the banner only carries the wait and the retry. */
  readonly causeShownInTurn: boolean;
  readonly retryAfterSeconds: number | undefined;
  readonly onRetry: () => void;
}) {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Banner, Button } = usePrimitives();
  const [retryAvailableAtMs] = useState(() => Date.now() + (retryAfterSeconds ?? 0) * 1000);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const secondsLeft = Math.max(0, Math.ceil((retryAvailableAtMs - nowMs) / 1000));

  // biome-ignore lint/plugin: timer: ticks the retry countdown, no framework equivalent
  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setInterval(() => setNowMs(Date.now()), COUNTDOWN_TICK_MS);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  const waiting = secondsLeft > 0;
  return (
    <Banner
      variant="error"
      testId="ai-agent-provider-error"
      actions={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={waiting}
          onClick={onRetry}
          testId="ai-agent-provider-error-retry"
        >
          {t("ai-agent:ui.retrySend")}
        </Button>
      }
    >
      {causeShownInTurn ? null : agentErrorText(t, locale, error)}
      {waiting ? (
        <span data-testid="ai-agent-provider-error-wait">
          {causeShownInTurn ? "" : " "}
          {t("ai-agent:ui.retryAfter", { seconds: secondsLeft })}
        </span>
      ) : causeShownInTurn ? (
        <span data-testid="ai-agent-provider-error-ready">{t("ai-agent:ui.retryReady")}</span>
      ) : null}
    </Banner>
  );
}
