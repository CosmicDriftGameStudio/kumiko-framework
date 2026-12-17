import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import type { HomeStatusStat } from "../app/dashboard-home-status.ts";

export type StatReport = HomeStatusStat & { readonly answeredAtMs: number };

type StatBoard = {
  readonly reports: ReadonlyMap<string, StatReport>;
  /** Ids of the tiles on screen: a tile that has not answered yet (or failed) is known here, not in `reports`. */
  readonly mounted: ReadonlySet<string>;
  readonly report: (statId: string, report: StatReport) => void;
  readonly register: (statId: string) => void;
  /** A tile that lost its figure takes the report back and stays on the board as waiting. */
  readonly unreport: (statId: string) => void;
  /** A tile leaving the screen takes its report with it. */
  readonly forget: (statId: string) => void;
};

const NO_REPORTS: ReadonlyMap<string, StatReport> = new Map();
const NO_TILES: ReadonlySet<string> = new Set();

const StatBoardContext = createContext<StatBoard>({
  reports: NO_REPORTS,
  mounted: NO_TILES,
  report: () => {},
  unreport: () => {},
  register: () => {},
  forget: () => {},
});

/** Collects what the stat tiles show, so the home status card can sum it up without asking again. */
export function StatBoardProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const [reports, setReports] = useState<ReadonlyMap<string, StatReport>>(NO_REPORTS);
  const [mounted, setMounted] = useState<ReadonlySet<string>>(NO_TILES);
  const report = useCallback((statId: string, next: StatReport) => {
    setReports((prev) => new Map(prev).set(statId, next));
  }, []);
  const unreport = useCallback((statId: string) => {
    setReports((prev) => {
      if (!prev.has(statId)) return prev;
      const next = new Map(prev);
      next.delete(statId);
      return next;
    });
  }, []);
  const register = useCallback((statId: string) => {
    setMounted((prev) => (prev.has(statId) ? prev : new Set(prev).add(statId)));
  }, []);
  const forget = useCallback((statId: string) => {
    setMounted((prev) => {
      if (!prev.has(statId)) return prev;
      const next = new Set(prev);
      next.delete(statId);
      return next;
    });
    setReports((prev) => {
      if (!prev.has(statId)) return prev;
      const next = new Map(prev);
      next.delete(statId);
      return next;
    });
  }, []);
  const board = useMemo(
    () => ({ reports, mounted, report, unreport, register, forget }),
    [reports, mounted, report, unreport, register, forget],
  );
  return <StatBoardContext value={board}>{children}</StatBoardContext>;
}

export function useStatBoard(): StatBoard {
  return useContext(StatBoardContext);
}
