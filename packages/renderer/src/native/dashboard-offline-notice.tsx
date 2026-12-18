import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import { View, type ViewProps } from "react-native";
import { QueryErrorBanner } from "../app/query-state-banners.tsx";
import { staleStampOf } from "../app/stale-notice-context.ts";
import type { DispatcherError } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { useNativeDashboardFormats } from "./dashboard-format.ts";
import { NativeTitleSubtitle } from "./system-cells.tsx";
import { isSystemLook } from "./system-look.ts";
import { useNativeTheme } from "./theme.tsx";

type OfflineReport = {
  readonly error: DispatcherError;
  readonly answeredAt: number;
  readonly refetch: () => Promise<void>;
};

type OfflineBoard = {
  /** True while a query shows its last answer without the network; the start page then speaks one line for it. */
  readonly offline: boolean;
  readonly report: (queryId: string, report: OfflineReport | undefined) => void;
};

/** Without a provider a query keeps showing its own error. */
export const OfflineBoardContext = createContext<OfflineBoard | undefined>(undefined);

const RETRY_ACTION = "retry";

/** The retry as a screen-reader action: the offline line has no button, but VoiceOver offers "Erneut versuchen" on it. */
export function retryAccessibilityProps(
  label: string,
  onRetry: () => void,
): Pick<ViewProps, "accessibilityActions" | "onAccessibilityAction"> {
  return {
    accessibilityActions: [{ name: RETRY_ACTION, label }],
    onAccessibilityAction: (event) => {
      if (event.nativeEvent.actionName === RETRY_ACTION) onRetry();
    },
  };
}

/** The iOS system look: the grey line under the large title, no banner and no button; screen readers get the retry as an action. */
export function OfflineSubtitle({
  answeredAt,
  onRetry,
}: {
  readonly answeredAt: number;
  readonly onRetry: () => void;
}): ReactNode {
  const t = useTranslation();
  const formats = useNativeDashboardFormats();
  const since = staleStampOf(formats, answeredAt);
  return (
    <View accessible {...retryAccessibilityProps(t("kumiko.actions.retry"), onRetry)}>
      <NativeTitleSubtitle
        testID="kumiko-screen-offline"
        text={
          since.day === undefined
            ? t("kumiko.native.stale.offlineAsOf", { time: since.time })
            : t("kumiko.native.stale.offlineAsOfDay", { day: since.day, time: since.time })
        }
      />
    </View>
  );
}

/** Whether the screen currently shows its last answer without the network. */
export function useScreenOffline(): boolean {
  return useContext(OfflineBoardContext)?.offline === true;
}

/** Collects the queries of a screen that lost the network while their last answer is on screen, and shows one line for all of them. */
export function OfflineNoticeProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const t = useTranslation();
  const systemLook = isSystemLook(useNativeTheme());
  const outer = useContext(OfflineBoardContext);
  const [reports, setReports] = useState<ReadonlyMap<string, OfflineReport>>(new Map());
  const report = useCallback((queryId: string, next: OfflineReport | undefined) => {
    setReports((prev) => {
      if (next === undefined && !prev.has(queryId)) return prev;
      const updated = new Map(prev);
      if (next === undefined) updated.delete(queryId);
      else updated.set(queryId, next);
      return updated;
    });
  }, []);
  const offline = [...reports.values()];
  const isOffline = offline.length > 0;
  const board = useMemo(() => ({ report, offline: isOffline }), [report, isOffline]);
  const retryAll = async (): Promise<void> => {
    await Promise.all(offline.map((entry) => entry.refetch()));
  };
  const oldest = offline.reduce<OfflineReport | undefined>(
    (found, next) => (found === undefined || next.answeredAt < found.answeredAt ? next : found),
    undefined,
  );
  // A host screen (the start page) already speaks for all its queries, a dashboard inside it adds none.
  if (outer !== undefined) return children;
  return (
    <OfflineBoardContext value={board}>
      {oldest === undefined ? null : systemLook ? (
        <OfflineSubtitle answeredAt={oldest.answeredAt} onRetry={() => void retryAll()} />
      ) : (
        <QueryErrorBanner
          error={oldest.error}
          translate={t}
          answeredAt={oldest.answeredAt}
          onRetry={retryAll}
        />
      )}
      {children}
    </OfflineBoardContext>
  );
}

/**
 * True while this query lost the network but still shows an earlier answer: the screen's single offline
 * line speaks for it, so the caller shows no error of its own.
 */
export function useReportOffline(args: {
  readonly error: DispatcherError | null;
  readonly hasData: boolean;
  readonly answeredAt: number | null;
  readonly refetch: () => Promise<void>;
}): boolean {
  const { error, hasData, answeredAt, refetch } = args;
  const board = useContext(OfflineBoardContext);
  const queryId = useId();
  const offlineError = error?.code === "network_error" && hasData ? error : null;
  useEffect(() => {
    if (board === undefined || offlineError === null || answeredAt === null) return;
    board.report(queryId, { error: offlineError, answeredAt, refetch });
    return () => board.report(queryId, undefined);
  }, [board, queryId, offlineError, answeredAt, refetch]);
  return board !== undefined && offlineError !== null && answeredAt !== null;
}
