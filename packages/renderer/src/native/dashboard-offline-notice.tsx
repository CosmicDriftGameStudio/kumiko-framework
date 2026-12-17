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
import { QueryErrorBanner } from "../app/query-state-banners.tsx";
import type { DispatcherError } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";

type OfflineReport = {
  readonly error: DispatcherError;
  readonly answeredAt: number;
  readonly refetch: () => Promise<void>;
};

type OfflineBoard = {
  readonly report: (queryId: string, report: OfflineReport | undefined) => void;
};

/** Without a provider a query keeps showing its own error. */
export const OfflineBoardContext = createContext<OfflineBoard | undefined>(undefined);

/** Collects the queries of a screen that lost the network while their last answer is on screen, and shows one line for all of them. */
export function OfflineNoticeProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const t = useTranslation();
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
  const board = useMemo(() => ({ report }), [report]);
  const offline = [...reports.values()];
  const oldest = offline.reduce<OfflineReport | undefined>(
    (found, next) => (found === undefined || next.answeredAt < found.answeredAt ? next : found),
    undefined,
  );
  // A host screen (the start page) already speaks for all its queries, a dashboard inside it adds none.
  if (outer !== undefined) return children;
  return (
    <OfflineBoardContext value={board}>
      {oldest === undefined ? null : (
        <QueryErrorBanner
          error={oldest.error}
          translate={t}
          answeredAt={oldest.answeredAt}
          onRetry={async () => {
            await Promise.all(offline.map((entry) => entry.refetch()));
          }}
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
