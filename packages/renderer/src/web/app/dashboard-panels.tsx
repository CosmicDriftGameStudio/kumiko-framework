import type {
  DashboardCustomPanel,
  DashboardFeedPanel,
  DashboardProgressListPanel,
  DashboardProgressTone,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useEffect } from "react";
import { resolveDashboardText } from "../../app/dashboard-text.ts";
import { rendererWarn } from "../../dev-console.ts";
import { EMPTY_VALUE_PLACEHOLDER, type Translate } from "../../headless/index.ts";
import { useExtensionSectionComponent, useExtensionSectionName } from "../../index.ts";
import { FeedList, type FeedRow } from "../widgets/feed-list.tsx";
import { ProgressList, type ProgressListRow } from "../widgets/progress-list.tsx";
import {
  type DashboardFormats,
  labelParamsFrom,
  QueryPanel,
  type ScreenParams,
} from "./dashboard-shared.tsx";

type FeedEnvelope = {
  readonly rows?: readonly { readonly primary: unknown; readonly trailing?: unknown }[];
  readonly total?: unknown;
};

function feedTotalText(
  showTotal: NonNullable<DashboardFeedPanel["showTotal"]>,
  data: FeedEnvelope,
  translate: Translate,
): string {
  const shown = (data.rows ?? []).length;
  const total = typeof data.total === "number" && Number.isFinite(data.total) ? data.total : shown;
  const key = showTotal === true ? undefined : showTotal.text;
  return translate(key ?? "kumiko.dashboard.list.shown-of-total", { shown, total });
}

export function FeedPanelBody({
  panel,
  label,
  screenParams,
  translate,
}: {
  readonly panel: DashboardFeedPanel;
  readonly label: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  return (
    <QueryPanel<FeedEnvelope>
      panel={panel}
      label={label}
      screenParams={screenParams}
      translate={translate}
      skeleton="rows"
      isEmpty={(data) => (data.rows ?? []).length === 0}
      {...(panel.showTotal !== undefined && {
        subtitle: (data: FeedEnvelope) => feedTotalText(panel.showTotal ?? true, data, translate),
      })}
    >
      {(data, formats) => {
        const rows: readonly FeedRow[] = (data.rows ?? []).map((row, i) => {
          const trailing = resolveDashboardText(row.trailing, translate, formats);
          return {
            id: String(i),
            primary:
              resolveDashboardText(row.primary, translate, formats) ?? EMPTY_VALUE_PLACEHOLDER,
            ...(trailing !== undefined && { trailing }),
          };
        });
        return <FeedList rows={rows} />;
      }}
    </QueryPanel>
  );
}

type ProgressListEnvelope = {
  readonly rows?: readonly Readonly<Record<string, unknown>>[];
} & Readonly<Record<string, unknown>>;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isProgressTone(value: unknown): value is DashboardProgressTone {
  return value === "default" || value === "danger";
}

type ProgressUsage = { readonly used: number; readonly limit: number | null };

function progressUsageOf(row: Readonly<Record<string, unknown>>): ProgressUsage | undefined {
  const { used, limit } = row;
  if (!isFiniteNumber(used)) return undefined;
  return limit === null || isFiniteNumber(limit) ? { used, limit } : undefined;
}

function toProgressListRow(
  row: Readonly<Record<string, unknown>>,
  index: number,
  translate: Translate,
  formats: DashboardFormats,
): ProgressListRow {
  const sub = resolveDashboardText(row["sub"], translate, formats);
  const usage = progressUsageOf(row);
  const explicitTone = isProgressTone(row["tone"]) ? row["tone"] : undefined;
  const common = {
    id: String(index),
    label: resolveDashboardText(row["label"], translate, formats) ?? EMPTY_VALUE_PLACEHOLDER,
    ...(sub !== undefined && { sub }),
  };
  if (usage === undefined) {
    return {
      ...common,
      value: resolveDashboardText(row["value"], translate, formats) ?? EMPTY_VALUE_PLACEHOLDER,
      fraction: isFiniteNumber(row["fraction"]) ? row["fraction"] : 0,
      ...(explicitTone !== undefined && { tone: explicitTone }),
    };
  }
  const { used, limit } = usage;
  const limitText =
    limit === null ? translate("kumiko.dashboard.progress.unlimited") : formats.formatNumber(limit);
  const exhausted = limit !== null && used >= limit;
  const tone = explicitTone ?? (exhausted ? "danger" : undefined);
  let fraction: number | null = null;
  if (limit !== null) fraction = limit === 0 ? 1 : used / limit;
  return {
    ...common,
    value: `${formats.formatNumber(used)} / ${limitText}`,
    fraction,
    ...(tone !== undefined && { tone }),
  };
}

export function ProgressListPanelBody({
  panel,
  label,
  screenParams,
  translate,
}: {
  readonly panel: DashboardProgressListPanel;
  readonly label: string;
  readonly screenParams: ScreenParams;
  readonly translate: Translate;
}): ReactNode {
  const { labelParams, subtitleField } = panel;
  return (
    <QueryPanel<ProgressListEnvelope>
      panel={panel}
      label={label}
      {...(labelParams !== undefined && {
        titleFrom: (data: ProgressListEnvelope) =>
          translate(panel.label, labelParamsFrom(labelParams, data)),
      })}
      {...(subtitleField !== undefined && {
        subtitle: (data: ProgressListEnvelope) => {
          const value = data[subtitleField];
          return typeof value === "string" && value !== "" ? value : undefined;
        },
      })}
      screenParams={screenParams}
      translate={translate}
      skeleton="rows"
      isEmpty={(data) => (data.rows ?? []).length === 0}
    >
      {(data, formats) => {
        const rows = (data.rows ?? []).map((row, i) =>
          toProgressListRow(row, i, translate, formats),
        );
        return <ProgressList rows={rows} />;
      }}
    </QueryPanel>
  );
}

// Resolves panel.component through the same extensionSectionComponents
// registry as entityEdit extension sections and list header slots; it
// stays at its array position instead of moving into a separate slot (see
// the file header comment on the registry). Renders nothing + a dev warning
// for an unregistered name, analogous to ListHeaderSlotMount in
// render-list.tsx.
export function CustomPanelBody({
  panel,
  screenId,
  filterParams,
}: {
  readonly panel: DashboardCustomPanel;
  readonly screenId: string;
  readonly filterParams: Readonly<Record<string, unknown>>;
}): ReactNode {
  const name = useExtensionSectionName(panel.component);
  const Component = useExtensionSectionComponent(name);
  useEffect(() => {
    if (name !== undefined && Component === undefined) {
      rendererWarn(
        `[kumiko] Dashboard custom-panel "${panel.id}" on screen "${screenId}" references component ` +
          `"${name}", which is not registered in clientFeatures.extensionSectionComponents — the panel renders nothing.`,
      );
    }
  }, [name, Component, panel.id, screenId]);
  if (Component === undefined) return null;
  // Dashboard panels have no entity; entityName carries the screen.id so
  // ExtensionSectionProps need not be loosened for this one mount site (that
  // would break every existing registered section that expects entityName to
  // be a guaranteed string).
  return (
    <Component
      entityName={screenId}
      entityId={null}
      screenId={screenId}
      filterParams={filterParams}
    />
  );
}
