import type {
  DashboardPanelDefinition,
  DashboardPanelVisibility,
  DashboardScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { createContext, type ReactNode, useContext, useEffect } from "react";
import type { ScreenParams } from "../app/dashboard-panel-payload.ts";
import { timeRangeParams } from "../app/dashboard-time-range.ts";
import { panelVisibilityGate, type VisibilityGate } from "../app/dashboard-visibility-gate.ts";
import { useNav } from "../app/nav.tsx";
import { evalVisibleWhen, type VisibleWhenVerdict } from "../app/visible-when.ts";
import { useLocale } from "../i18n.tsx";
import { type UseQueryResult, useQuery } from "../index.ts";
import { useReportOffline } from "./dashboard-offline-notice.tsx";
import { useRegisterRefetch } from "./screen-refresh.tsx";

const RefreshIntervalContext = createContext<number | undefined>(undefined);

export function DashboardRefreshProvider({
  intervalMs,
  children,
}: {
  readonly intervalMs: number | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return <RefreshIntervalContext value={intervalMs}>{children}</RefreshIntervalContext>;
}

/** Live query of a panel or gate; polls at the screen's `refresh` interval. */
export function useDashboardQuery<TData>(
  type: string,
  payload: Readonly<Record<string, unknown>>,
  options: {
    readonly resultField?: string;
    /** Redraw on every answer, even an unchanged one: for what shows when the answer came. */
    readonly trackAnswers?: boolean;
  } = {},
): UseQueryResult<TData> & { readonly answeredAt: number | null } {
  const refreshIntervalMs = useContext(RefreshIntervalContext);
  const result = useQuery<TData>(type, payload, {
    live: true,
    ...(options.trackAnswers === true && { trackAnswers: true }),
    ...(options.resultField !== undefined && { resultField: options.resultField }),
    ...(refreshIntervalMs !== undefined && { refetchIntervalMs: refreshIntervalMs }),
  });
  useRegisterRefetch(result.refetch);
  const speaksOffline = useReportOffline({
    error: result.error,
    hasData: result.data !== null,
    answeredAt: result.answeredAt,
    refetch: result.refetch,
  });
  return speaksOffline ? { ...result, error: null } : result;
}

export type NativeScreenParams = {
  readonly screenParams: ScreenParams;
  /** A record-bound dashboard opened without its record id runs no query. */
  readonly recordMissing: boolean;
};

export function useNativeScreenParams(screen: DashboardScreenDefinition): NativeScreenParams {
  const nav = useNav();
  const timeZone = useLocale().timeZone();
  const { filter, timeRange, record } = screen;
  const filterValue = filter === undefined ? "" : (nav.searchParams[filter.id] ?? "");
  const recordId = record === undefined ? "" : (nav.searchParams[record.param] ?? "");
  const recordKey = record?.payloadKey ?? record?.param;
  return {
    recordMissing: record !== undefined && recordId === "",
    screenParams: {
      filterParams: filter === undefined || filterValue === "" ? {} : { [filter.id]: filterValue },
      rangeParams:
        timeRange === undefined
          ? {}
          : timeRangeParams(timeRange, nav.searchParams[timeRange.id], timeZone).params,
      recordParams: recordKey === undefined || recordId === "" ? {} : { [recordKey]: recordId },
      ...(recordId !== "" && { recordId }),
    },
  };
}

type GatePlaceholder = (verdict: "loading" | "error", retry: () => void) => ReactNode;

function GateQuery({
  visibleWhen,
  gate,
  onVerdict,
  placeholder,
  children,
}: {
  readonly visibleWhen: DashboardPanelVisibility;
  readonly gate: VisibilityGate;
  readonly onVerdict: ((verdict: VisibleWhenVerdict) => void) | undefined;
  readonly placeholder: GatePlaceholder | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const result = useDashboardQuery<Readonly<Record<string, unknown>>>(gate.query, gate.payload);
  const verdict = evalVisibleWhen(visibleWhen, result);
  useEffect(() => onVerdict?.(verdict), [verdict, onVerdict]);
  if (verdict === "visible") return children;
  if (verdict === "hidden" || placeholder === undefined) return null;
  return placeholder(verdict, () => void result.refetch());
}

/** Hidden while the gate loads, fails or does not match, like the web grid. */
export function VisibleWhenGate({
  panel,
  screenParams,
  onVerdict,
  placeholder,
  children,
}: {
  readonly panel: DashboardPanelDefinition;
  readonly screenParams: ScreenParams;
  /** Lets a caller see the gate's answer while the gated children are not mounted. */
  readonly onVerdict?: ((verdict: VisibleWhenVerdict) => void) | undefined;
  /** Stands in while the gate loads or after it failed; without it the panel is just absent. */
  readonly placeholder?: GatePlaceholder | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const gate = panelVisibilityGate(panel, screenParams);
  if (panel.visibleWhen === undefined || gate === undefined) return children;
  return (
    <GateQuery
      visibleWhen={panel.visibleWhen}
      gate={gate}
      onVerdict={onVerdict}
      placeholder={placeholder}
    >
      {children}
    </GateQuery>
  );
}
