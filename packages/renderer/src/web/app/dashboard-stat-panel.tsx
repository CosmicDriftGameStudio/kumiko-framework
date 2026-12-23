import type { DashboardStatPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useEffect } from "react";
import { countedLabelOf } from "../../app/counted-label.ts";
import { readStatTone as readTone, statToneOf } from "../../app/dashboard-stat-tone.ts";
import { resolveDashboardText } from "../../app/dashboard-text.ts";
import { namedFilterNavigateAllows, navigateTargetAllows } from "../../app/screen-access.ts";
import { rendererWarn } from "../../dev-console.ts";
import { EMPTY_VALUE_PLACEHOLDER, type Translate } from "../../headless/index.ts";
import { isRecord } from "../../headless/is-record.ts";
import {
  useAppFeatures,
  useExtensionSectionComponent,
  useExtensionSectionName,
  useNav,
  useUserRoles,
} from "../../index.ts";
import { useIsBelowSmViewport } from "../primitives/use-narrow-viewport.ts";
import {
  StatCard,
  type StatDelta,
  type StatLink,
  StatStripCell,
  type StatTone,
} from "../widgets/stat.tsx";
import { StatBoxCell } from "../widgets/stat-box-cell.tsx";
import { LoadingState } from "../widgets/states.tsx";
import { optionalDashboardNavigationLink } from "./dashboard-navigation-link.ts";
import {
  type DashboardFormats,
  PanelError,
  panelPayload,
  type ScreenParams,
  useDashboardFormats,
  useDashboardQuery,
  useReportPanelLoaded,
} from "./dashboard-shared.tsx";

function isSparkPoint(
  value: unknown,
): value is { readonly atMs: number; readonly value: number | null } {
  if (!isPlainObject(value)) return false;
  return typeof value["value"] === "number" || value["value"] === null;
}

function readSparkline(
  panel: DashboardStatPanel,
  record: Readonly<Record<string, unknown>>,
): readonly number[] | undefined {
  if (panel.sparklineField === undefined) return undefined;
  const raw = record[panel.sparklineField];
  if (!Array.isArray(raw)) return undefined;
  return raw.filter(isSparkPoint).flatMap((p) => (p.value === null ? [] : [p.value]));
}

function fallbackText<T extends string | undefined>(raw: unknown, placeholder: T): string | T {
  if (raw === undefined || raw === null || isRecord(raw)) return placeholder;
  return String(raw);
}

type StatPanelBodyProps = {
  readonly panel: DashboardStatPanel;
  readonly label: string;
  readonly screenId: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
  readonly variant: "card" | "card-standalone" | "strip" | "strip-compact";
};

// Hidden before any query hook runs: the tile's own count query would be refused for this user.
export function useStatNavigateAllowed(): (panel: StatPanelBodyProps["panel"]) => boolean {
  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  return ({ navigate }) =>
    navigate === undefined ||
    (navigateTargetAllows({ screen: navigate.screen }, appFeatures, userRoles) &&
      namedFilterNavigateAllows(navigate, appFeatures, userRoles));
}

export function StatPanelBody(props: StatPanelBodyProps): ReactNode {
  const navigateAllowed = useStatNavigateAllowed();
  if (!navigateAllowed(props.panel)) return null;
  return <StatPanelContent {...props} />;
}

// Resolved HERE (not in a separate always-rendered child) so `icon` on <StatCard> is
// `undefined` — not a React element that renders empty — when the icon name isn't registered.
// StatCard gates its accent chip on `icon !== undefined`, so a resolved-but-hidden element
// used to leave a stray accent-colored chip next to the label.
function useStatIcon(panel: DashboardStatPanel, screenId: string) {
  const iconName = useExtensionSectionName(panel.icon);
  const Icon = useExtensionSectionComponent(iconName);
  useEffect(() => {
    if (panel.icon !== undefined && iconName !== undefined && Icon === undefined) {
      rendererWarn(
        `[kumiko] Dashboard stat-panel "${panel.id}" on screen "${screenId}" references icon ` +
          `"${iconName}", which is not registered in clientFeatures.extensionSectionComponents.`,
      );
    }
  }, [panel.icon, panel.id, iconName, Icon, screenId]);
  return Icon;
}

function StatPanelContent({
  panel,
  label,
  screenId,
  screenParams,
  translate,
  variant,
}: StatPanelBodyProps): ReactNode {
  const formats = useDashboardFormats();
  const belowSm = useIsBelowSmViewport();
  const nav = useNav();
  const link: StatLink | undefined = optionalDashboardNavigationLink(nav, panel.navigate);
  const Icon = useStatIcon(panel, screenId);

  const { data, error, loading, refetch } = useDashboardQuery<Readonly<Record<string, unknown>>>(
    panel.query,
    // A navigate tile counts exactly what its target list can reproduce from the URL.
    panel.navigate === undefined ? panelPayload(panel, screenParams) : (panel.params ?? {}),
    { ...(panel.resultField !== undefined && { resultField: panel.resultField }) },
  );
  useReportPanelLoaded(data, loading);
  if (loading && data === null) return <LoadingState rows={2} />;
  if (error !== null) {
    return <PanelError label={label} error={error} onRetry={() => void refetch()} />;
  }
  const icon =
    Icon !== undefined ? (
      <Icon
        entityName={screenId}
        entityId={null}
        screenId={screenId}
        filterParams={screenParams.filterParams}
      />
    ) : undefined;
  const record = data ?? {};
  const field = (name: string | undefined): unknown =>
    name !== undefined ? record[name] : undefined;
  const rawValue = record[panel.valueField];
  const count = typeof rawValue === "number" ? rawValue : undefined;
  const sub = field(panel.subField);
  const subTone = readTone(field(panel.subToneField));
  const dynamicLabel = field(panel.labelField);
  const staticLabel =
    belowSm && panel.labelNarrow !== undefined
      ? translate(panel.labelNarrow, count !== undefined ? { count } : {})
      : label;
  const delta = readDelta(panel, record);
  const spark = readSparkline(panel, record);
  const subText = resolveDashboardText(sub, translate, formats) ?? fallbackText(sub, undefined);
  const narrow =
    panel.narrowLabel !== undefined
      ? countedLabelOf(translate, panel.narrowLabel, count)
      : undefined;
  return (
    <StatVariantCell
      variant={variant}
      cell={{
        label: typeof dynamicLabel === "string" && dynamicLabel !== "" ? dynamicLabel : staticLabel,
        value: statValueText(rawValue, panel.valueFormat, translate, formats),
        tone: statToneOf(panel, record) ?? "default",
        testId: `dashboard-panel-${panel.id}`,
        ...(narrow !== undefined && {
          narrowLabel: narrow.text,
          narrowLabelHasCount: narrow.hasCount,
        }),
        ...(subText !== undefined && { sub: subText }),
        ...(subTone !== undefined && { subTone }),
        ...(delta !== undefined && { delta }),
        ...(spark !== undefined && { spark }),
        icon,
        ...(Icon !== undefined && { accentColor: panel.accentColor }),
        ...(link !== undefined && { link }),
      }}
    />
  );
}

type StatCellProps = {
  readonly icon: ReactNode;
  readonly label: string;
  readonly narrowLabel?: string;
  readonly narrowLabelHasCount?: boolean;
  readonly value: string;
  readonly tone: StatTone;
  readonly accentColor?: string;
  readonly sub?: string;
  readonly subTone?: StatTone;
  readonly delta?: StatDelta;
  readonly spark?: readonly number[];
  readonly testId: string;
  readonly link?: StatLink;
};

function StatVariantCell({
  variant,
  cell,
}: {
  readonly variant: StatPanelBodyProps["variant"];
  readonly cell: StatCellProps;
}): ReactNode {
  if (variant === "strip-compact") {
    const { accentColor: _unused, ...boxCell } = cell;
    return <StatBoxCell {...boxCell} />;
  }
  const { narrowLabel: _narrow, narrowLabelHasCount: _hasCount, ...tileCell } = cell;
  if (variant === "strip") return <StatStripCell {...tileCell} />;
  if (variant === "card") return <StatCard {...tileCell} inset />;
  return <StatCard {...tileCell} subBelow />;
}

function statValueText(
  rawValue: unknown,
  valueFormat: DashboardStatPanel["valueFormat"],
  translate: Translate,
  formats: DashboardFormats,
): string {
  if (typeof rawValue !== "number") {
    return (
      resolveDashboardText(rawValue, translate, formats) ??
      fallbackText(rawValue, EMPTY_VALUE_PLACEHOLDER)
    );
  }
  if (valueFormat?.kind === "relativeTime") return formats.formatRelative(rawValue);
  return formats.formatPanelValue(valueFormat)(rawValue);
}

function readDelta(
  panel: DashboardStatPanel,
  record: Readonly<Record<string, unknown>>,
): StatDelta | undefined {
  if (panel.deltaField === undefined || panel.deltaDirectionField === undefined) return undefined;
  const value = record[panel.deltaField];
  const direction = record[panel.deltaDirectionField];
  if (value === undefined || value === null) return undefined;
  if (direction !== "up" && direction !== "down") return undefined;
  const tone = readTone(
    panel.deltaToneField !== undefined ? record[panel.deltaToneField] : undefined,
  );
  return { value: String(value), direction, ...(tone !== undefined && { tone }) };
}
