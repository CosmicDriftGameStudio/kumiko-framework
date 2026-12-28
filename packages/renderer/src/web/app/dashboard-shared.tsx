import type {
  DashboardCurrencyFormat,
  DashboardPanelEmptyState,
  DashboardPanelQueryOptions,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { ChevronRight } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { panelPayload, type ScreenParams } from "../../app/dashboard-panel-payload.ts";
import { resolveSafeLocale } from "../../headless/format/safe-locale.ts";
import { currencyDecimals, type Translate } from "../../headless/index.ts";
import { useRelativeTimeFormatter } from "../../hooks/relative-time.ts";
import {
  dispatcherErrorText,
  type UseQueryResult,
  useLocale,
  usePrimitives,
  useQuery,
  useTranslation,
} from "../../index.ts";
import { serverNowMs } from "../../server-clock.ts";
import { cn } from "../lib/cn.ts";
import { formatMoney } from "../primitives/money-input.tsx";
import { Skeleton } from "../ui/skeleton.tsx";
import { EmptyState, LoadingState } from "../widgets/states.tsx";

const SKELETON_SEGMENT_WIDTHS = ["100%", "72%", "48%"] as const;

// The dashboard grid has twelve columns on wide screens, so a stat tile is a quarter of the row.
export const STAT_PANEL = "lg:col-span-3";

export const WIDE_PANEL = "sm:col-span-2 lg:col-span-12";

export const HALF_PANEL = "sm:col-span-2 lg:col-span-6";

export const THIRD_PANEL = "lg:col-span-4";

export const TWO_THIRDS_PANEL = "sm:col-span-2 lg:col-span-8";

const CURRENCY_CODE_PATTERN = /^[A-Za-z]{3}$/;

export const HOUR_MS = 3_600_000;

export const DAY_MS = 24 * HOUR_MS;

const SKELETON_BAR_HEIGHTS = ["40%", "65%", "50%", "85%", "60%", "75%", "45%", "70%"];

export {
  labelParamsFrom,
  panelPayload,
  type ScreenParams,
} from "../../app/dashboard-panel-payload.ts";

type RefetchQuery = () => Promise<void>;

type DashboardQueryRuntime = {
  /** Polling interval for every panel and gate query; undefined = off. */
  readonly refreshIntervalMs: number | undefined;
  /** Adds a query's refetch to the set `refetchAll` walks; returns its removal. */
  readonly register: (refetch: RefetchQuery) => () => void;
  /** Reloads the record query and every registered panel query, e.g. after a popup changed a row. */
  readonly refetchAll: RefetchQuery;
};

export const DashboardQueryContext = createContext<DashboardQueryRuntime>({
  refreshIntervalMs: undefined,
  register: () => () => {},
  refetchAll: async () => {},
});

export function useRefetchRegistry(): {
  readonly register: DashboardQueryRuntime["register"];
  readonly refetchRegistered: () => Promise<void>;
} {
  const registered = useRef(new Set<RefetchQuery>());
  const register = useCallback((refetch: RefetchQuery) => {
    registered.current.add(refetch);
    return () => {
      registered.current.delete(refetch);
    };
  }, []);
  const refetchRegistered = useCallback(async () => {
    await Promise.all([...registered.current].map((refetch) => refetch()));
  }, []);
  return { register, refetchRegistered };
}

/** Live query of a panel or gate that takes part in the dashboard's refresh:
 *  polls at the screen's interval and is refetched by `refetchAll` after an
 *  action. A disabled query registers nothing. */
export function useDashboardQuery<TData>(
  type: string,
  payload: Readonly<Record<string, unknown>>,
  options: { readonly enabled?: boolean; readonly resultField?: string } = {},
): UseQueryResult<TData> {
  const { refreshIntervalMs, register } = useContext(DashboardQueryContext);
  const enabled = options.enabled ?? true;
  const result = useQuery<TData>(type, payload, {
    live: true,
    enabled,
    ...(options.resultField !== undefined && { resultField: options.resultField }),
    ...(refreshIntervalMs !== undefined && { refetchIntervalMs: refreshIntervalMs }),
  });
  const { refetch } = result;
  useEffect(() => (enabled ? register(refetch) : undefined), [enabled, register, refetch]);
  return result;
}

export type DashboardFormats = {
  readonly timeZone: string;
  readonly formatNumber: (value: number) => string;
  readonly formatPercent: (fraction: number) => string;
  readonly formatDay: (atMs: number) => string;
  readonly formatMonth: (atMs: number) => string;
  readonly formatHour: (atMs: number) => string;
  readonly formatDateTime: (atMs: number) => string;
  /** Weekday and full date, no time: "Tuesday, 3 November 2026". */
  readonly formatLongDate: (atMs: number) => string;
  /** Weekday, day and month: "Tuesday, 3 November". */
  readonly formatWeekdayDate: (atMs: number) => string;
  readonly formatMedium: (atMs: number) => string;
  readonly formatMinor: (amountMinor: number, currency: string, fractionDigits?: number) => string;
  /** "5 minutes ago"; the component that called `useDashboardFormats` redraws on a
   *  timer while at least one of its renders used this. */
  readonly formatRelative: (atMs: number) => string;
  /** Number formatter for a panel; currency when `valueFormat` is set. */
  readonly formatPanelValue: (
    valueFormat: DashboardCurrencyFormat | undefined,
  ) => (value: number) => string;
  /** Compact number without a currency symbol ("30 mil", "30K"); a currency valueFormat is read as minor units. For labels above bars. */
  readonly formatPanelCompactNumber: (
    valueFormat: DashboardCurrencyFormat | undefined,
  ) => (value: number) => string;
  /** Compact variant of `formatPanelValue` for chart axes ("1,5 Mio. €"). */
  readonly formatPanelAxisValue: (
    valueFormat: DashboardCurrencyFormat | undefined,
  ) => (value: number) => string;
};

export function useDashboardFormats(): DashboardFormats {
  const resolver = useLocale();
  const locale = resolver.locale();
  const timeZone = resolver.timeZone();
  const formatRelative = useRelativeTimeFormatter(locale);
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  // Without the significant-digit cap, values below the locale's first
  // abbreviation step keep a decimal ("298.989,9 €" in de); lessPrecision
  // picks whichever rule rounds more, so that becomes "299.000 €" while
  // "1,5 Mio. €" keeps its one decimal.
  const compactOptions = {
    notation: "compact",
    maximumFractionDigits: 1,
    maximumSignificantDigits: 3,
    roundingPriority: "lessPrecision",
  } as const satisfies Intl.NumberFormatOptions;
  const compactNumber = new Intl.NumberFormat(locale, compactOptions);
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const day = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", timeZone });
  const month = new Intl.DateTimeFormat(locale, { month: "2-digit", year: "numeric", timeZone });
  const hour = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone });
  const dateTime = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  const longDate = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone });
  const weekdayDate = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone,
  });
  const medium = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone });
  const formatMinor = (amountMinor: number, currency: string, fractionDigits?: number): string =>
    formatMoney(amountMinor, currency, {
      locale,
      ...(fractionDigits !== undefined && {
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      }),
    });
  return {
    timeZone,
    formatMedium: (atMs) => medium.format(atMs),
    formatMinor,
    formatRelative,
    formatPanelValue: (valueFormat) =>
      valueFormat === undefined
        ? (value) => number.format(value)
        : (value) => formatMinor(value, valueFormat.currency, valueFormat.fractionDigits),
    formatPanelCompactNumber: (valueFormat) => {
      const decimals =
        valueFormat !== undefined && CURRENCY_CODE_PATTERN.test(valueFormat.currency)
          ? currencyDecimals(valueFormat.currency)
          : 0;
      return (value) => compactNumber.format(value / 10 ** decimals);
    },
    formatPanelAxisValue: (valueFormat) => {
      if (valueFormat === undefined || !CURRENCY_CODE_PATTERN.test(valueFormat.currency)) {
        return (value) => compactNumber.format(value);
      }
      const compactMoney = new Intl.NumberFormat(resolveSafeLocale(locale), {
        ...compactOptions,
        style: "currency",
        currency: valueFormat.currency,
      });
      const decimals = currencyDecimals(valueFormat.currency);
      return (value) => compactMoney.format(value / 10 ** decimals);
    },
    formatNumber: (value) => number.format(value),
    formatPercent: (fraction) => percent.format(fraction),
    formatDay: (atMs) => day.format(atMs),
    formatMonth: (atMs) => month.format(atMs),
    formatHour: (atMs) => hour.format(atMs),
    formatDateTime: (atMs) => dateTime.format(atMs),
    formatLongDate: (atMs) => longDate.format(atMs),
    formatWeekdayDate: (atMs) => weekdayDate.format(atMs),
  };
}

export function PanelShell({
  testId,
  title,
  titleBadge,
  subtitle,
  subtitlePlacement = "aside",
  action,
  footer,
  plain = false,
  collapsible = false,
  children,
}: {
  readonly testId: string;
  /** Without a title the panel has no header (a titleless stat-group). */
  readonly title?: string;
  /** Pill right of the title. */
  readonly titleBadge?: ReactNode;
  readonly subtitle?: string;
  /** "aside" keeps the subtitle at the right of the header; "below" puts it under the title. */
  readonly subtitlePlacement?: "below" | "aside";
  readonly action?: ReactNode;
  readonly footer?: ReactNode;
  /** Without a card frame: the content stands flush on the page, under a small muted title. */
  readonly plain?: boolean;
  /** Starts closed, opened by a button in the heading. */
  readonly collapsible?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(!collapsible);
  const headingClass = plain
    ? "text-[13px] font-medium text-muted-foreground break-words"
    : "text-sm font-semibold break-words";
  const heading = !collapsible ? (
    title
  ) : (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => setOpen((wasOpen) => !wasOpen)}
      className="flex items-center gap-1 text-left max-md:min-h-11"
    >
      <ChevronRight className={cn("size-4 shrink-0", open && "rotate-90")} aria-hidden="true" />
      {title}
    </button>
  );
  return (
    <section
      data-testid={testId}
      className={cn(
        "flex h-full flex-col",
        !plain &&
          "rounded-lg border border-border bg-card text-card-foreground shadow-[var(--card-shadow)]",
      )}
    >
      {(title !== undefined || action !== undefined) && (
        <header
          className={cn(
            "flex shrink-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-2",
            !plain && "px-4 pt-3.5",
          )}
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            {title !== undefined &&
              (titleBadge === undefined ? (
                <h2 className={headingClass}>{heading}</h2>
              ) : (
                <div className="flex min-w-0 items-center gap-2">
                  <h2 className={headingClass}>{heading}</h2>
                  {titleBadge}
                </div>
              ))}
            {subtitle !== undefined && subtitlePlacement === "below" && (
              <p
                data-slot="panel-subtitle"
                className="text-[12.5px] tabular-nums text-muted-foreground"
              >
                {subtitle}
              </p>
            )}
          </div>
          {((subtitle !== undefined && subtitlePlacement === "aside") || action !== undefined) && (
            // min-w-0: a long subtitle wraps instead of widening the panel; on a phone it stacks under the title.
            <div className="ml-auto flex min-w-0 items-baseline gap-3 max-sm:ml-0 max-sm:w-full max-sm:flex-col max-sm:items-start max-sm:gap-2">
              {subtitle !== undefined && subtitlePlacement === "aside" && (
                <p
                  data-slot="panel-subtitle"
                  className="text-[12.5px] tabular-nums text-muted-foreground"
                >
                  {subtitle}
                </p>
              )}
              {action}
            </div>
          )}
        </header>
      )}
      {(open || !collapsible) && (
        <div
          className={cn(
            "grow",
            plain
              ? "pt-1 [&_td:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:first-child]:pl-0 [&_th:last-child]:pr-0"
              : "px-4 pt-3",
            !plain && footer === undefined && "pb-4",
          )}
        >
          {children}
        </div>
      )}
      {(open || !collapsible) && footer !== undefined && (
        <footer
          className={cn(
            "mt-2.5 flex shrink-0 flex-wrap items-center gap-x-1 border-t border-border-row pt-2.5 text-[12.5px] text-muted-foreground",
            !plain && "mx-4 mb-4",
          )}
        >
          {footer}
        </footer>
      )}
    </section>
  );
}

export function PanelError({
  label,
  error,
  onRetry,
  testId,
}: {
  readonly label: string;
  readonly error: Parameters<typeof dispatcherErrorText>[0];
  readonly onRetry: () => void;
  readonly testId?: string;
}): ReactNode {
  const { Button } = usePrimitives();
  const t = useTranslation();
  return (
    <div
      role="alert"
      data-testid={testId}
      className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-status-bad/40 px-4 py-6 text-sm"
    >
      <div className="font-medium text-status-bad">
        {t("kumiko.dashboard.panel.error.title", { label })}
      </div>
      <div className="text-muted-foreground">{dispatcherErrorText(error, t)}</div>
      <Button variant="secondary" onClick={onRetry}>
        {t("kumiko.dashboard.panel.error.retry")}
      </Button>
      <div className="text-xs text-muted-foreground">
        {t("kumiko.dashboard.panel.error.isolated")}
      </div>
    </div>
  );
}

type SkeletonShape = "bars" | "segments" | "rows";

export function PanelSkeleton({ shape }: { readonly shape: SkeletonShape }): ReactNode {
  const t = useTranslation();
  if (shape === "rows") return <LoadingState rows={3} />;
  if (shape === "segments") {
    return (
      <output aria-label={t("kumiko.widget.loading")} className="flex flex-col gap-4">
        {SKELETON_SEGMENT_WIDTHS.map((width) => (
          <div key={width} className="flex flex-col gap-1.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-2.5 rounded-full" style={{ width }} />
          </div>
        ))}
      </output>
    );
  }
  return (
    <output aria-label={t("kumiko.widget.loading")} className="flex h-40 items-end gap-1">
      {SKELETON_BAR_HEIGHTS.map((height) => (
        <Skeleton key={height} className="flex-1" style={{ height }} />
      ))}
    </output>
  );
}

// Without loaded data the derived line cannot be computed; the static line keeps the header height
// from jumping when the data arrives.
function resolveSubtitle<TData>(
  subtitle: string | ((data: TData) => string | undefined) | undefined,
  fallback: string | undefined,
  data: TData | undefined,
): string | undefined {
  if (typeof subtitle !== "function") return subtitle;
  return data === undefined ? fallback : subtitle(data);
}

type QueryPanelProps<TData> = {
  readonly panel: DashboardPanelQueryOptions &
    DashboardPanelEmptyState & { readonly id: string; readonly query: string };
  readonly label: string;
  /** Title derived from the loaded data; `label` stands in until then. */
  readonly titleFrom?: (data: TData) => string | undefined;
  /** A function derives the line from the loaded data (e.g. "n of m"); `staticSubtitle` stands in until then. */
  readonly subtitle?: string | ((data: TData) => string | undefined);
  readonly staticSubtitle?: string;
  readonly subtitlePlacement?: "below" | "aside";
  /** Pill right of the title, derived from the loaded data. */
  readonly titleBadge?: (data: TData) => ReactNode;
  readonly action?: ReactNode;
  /** Rendered under the body, only once data is shown. */
  readonly footer?: (data: TData) => ReactNode;
  /** Replaces the whole panel shell once data is shown, e.g. a one-line summary on phones. */
  readonly replaceShell?: (data: TData) => ReactNode;
  readonly plain?: boolean;
  readonly collapsible?: boolean;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
  readonly skeleton: SkeletonShape;
  readonly isEmpty: (data: TData) => boolean;
  /** Receives the formats of the panel itself, so a relative time inside the body
   *  redraws this panel and nothing else. */
  readonly children: (data: TData, formats: DashboardFormats) => ReactNode;
};

function panelBodyOf<TData>({
  panel,
  label,
  translate,
  skeleton,
  isEmpty,
  children,
  formats,
  state: { data, error, loading, refetch },
}: Pick<
  QueryPanelProps<TData>,
  "panel" | "label" | "translate" | "skeleton" | "isEmpty" | "children"
> & {
  readonly formats: DashboardFormats;
  readonly state: UseQueryResult<TData>;
}): { readonly body: ReactNode; readonly shown: TData | undefined } {
  if (loading && data === null)
    return { body: <PanelSkeleton shape={skeleton} />, shown: undefined };
  if (error !== null) {
    return {
      body: <PanelError label={label} error={error} onRetry={() => void refetch()} />,
      shown: undefined,
    };
  }
  if (data === null || isEmpty(data)) {
    return {
      body: (
        <EmptyState
          title={translate(panel.emptyLabel ?? "kumiko.list.no-entries")}
          description={panel.emptyHint !== undefined ? translate(panel.emptyHint) : undefined}
        />
      ),
      shown: undefined,
    };
  }
  return { body: children(data, formats), shown: data };
}

export function QueryPanel<TData>({
  panel,
  label,
  titleFrom,
  subtitle,
  staticSubtitle,
  subtitlePlacement,
  titleBadge,
  action,
  footer,
  replaceShell,
  plain,
  collapsible,
  screenParams,
  translate,
  skeleton,
  isEmpty,
  children,
}: QueryPanelProps<TData>): ReactNode {
  const formats = useDashboardFormats();
  const { data, error, loading, refetch } = useDashboardQuery<TData>(
    panel.query,
    panelPayload(panel, screenParams),
    { ...(panel.resultField !== undefined && { resultField: panel.resultField }) },
  );
  useReportPanelLoaded(data, loading);
  const { body, shown } = panelBodyOf({
    panel,
    label,
    translate,
    skeleton,
    isEmpty,
    children,
    formats,
    state: { data, error, loading, refetch },
  });
  if (shown !== undefined && replaceShell !== undefined) return replaceShell(shown);
  return (
    <PanelShell
      testId={`dashboard-panel-${panel.id}`}
      // An empty answer still counts, so the title is derived from it and not only from shown rows.
      title={(data !== null && error === null ? titleFrom?.(data) : undefined) ?? label}
      {...(shown !== undefined && titleBadge !== undefined && { titleBadge: titleBadge(shown) })}
      subtitle={resolveSubtitle(subtitle, staticSubtitle, shown)}
      {...(subtitlePlacement !== undefined && { subtitlePlacement })}
      action={action}
      footer={shown !== undefined ? footer?.(shown) : undefined}
      {...(plain === true && { plain })}
      // A failure must not sit behind a closed heading, where it looks like a panel with nothing in it.
      {...(collapsible === true && error === null && { collapsible })}
    >
      {body}
    </PanelShell>
  );
}

// Starts at render time and restarts whenever the merged query params change;
// panels additionally report each successful (re)load, so live refetches and
// retries keep the stamp current. An older report never replaces a newer answer-based stamp;
// the render-time stamp is only a guess from the device clock until the first answer, so
// that answer wins even when the app clock is pinned behind the device.
export function useLoadedAt(screenParams: ScreenParams): {
  readonly loadedAtMs: number;
  readonly reportLoaded: (atMs: number) => void;
} {
  const paramsKey = JSON.stringify([
    screenParams.filterParams,
    screenParams.rangeParams,
    screenParams.recordParams,
  ]);
  const [loaded, setLoaded] = useState(() => ({
    paramsKey,
    atMs: serverNowMs(),
    answered: false,
  }));
  if (loaded.paramsKey !== paramsKey) {
    setLoaded({ paramsKey, atMs: serverNowMs(), answered: false });
  }
  const reportLoaded = useCallback(
    (atMs: number) =>
      setLoaded((prev) =>
        prev.answered && prev.atMs >= atMs ? prev : { ...prev, atMs, answered: true },
      ),
    [],
  );
  return { loadedAtMs: loaded.atMs, reportLoaded };
}

export const PanelLoadedContext = createContext<(atMs: number) => void>(() => {});

// While `loading`, `data` still holds the answer to the previous params (useQuery keeps it
// until the new one lands), so only a settled answer may stamp the header.
export function useReportPanelLoaded(data: unknown, loading: boolean): void {
  const reportLoaded = useContext(PanelLoadedContext);
  useEffect(() => {
    if (data !== null && !loading) reportLoaded(serverNowMs());
  }, [data, loading, reportLoaded]);
}
