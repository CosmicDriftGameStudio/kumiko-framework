import type { DashboardScreenPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useContext, useEffect } from "react";
import { type DashboardRow, useDashboardRow } from "../../app/dashboard-row-disclosure.tsx";
import { NO_GATE_PAYLOAD, visibilityGate } from "../../app/dashboard-visibility-gate.ts";
import { screenTitleKey } from "../../app/shell-breadcrumb.ts";
import type { Translate } from "../../headless/index.ts";
import {
  EmbeddedScreenProvider,
  type EmbeddedScreenTarget,
  evalVisibleWhen,
  KumikoScreen,
  useEmbeddedScreen,
  usePrimitives,
  useTranslation,
} from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { EmbeddedFormProvider } from "../primitives/index.tsx";
import { SectionCard } from "../widgets/section-card.tsx";
import { StatusBadge } from "../widgets/status-badge.tsx";
import { PanelError, WIDE_PANEL } from "./dashboard-shared.tsx";
import { VisibilityQueryContext } from "./dashboard-visibility.tsx";

// A raw description is agent-facing prose; only an i18n key is user-facing copy.
function embeddedDescription(raw: string | undefined, translate: Translate): string | undefined {
  if (raw === undefined) return undefined;
  const translated = translate(raw);
  return translated !== raw ? translated : undefined;
}

function PanelFrame({
  panelId,
  className,
  children,
}: {
  readonly panelId: string;
  readonly className: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className={cn(className, WIDE_PANEL)} data-testid={`dashboard-panel-${panelId}`}>
      {children}
    </div>
  );
}

function PanelHeading({
  panel,
  title,
  showsStatus,
  translate,
}: {
  readonly panel: DashboardScreenPanel;
  readonly title: string;
  readonly showsStatus: boolean;
  readonly translate: Translate;
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h3
        data-testid={`dashboard-panel-${panel.id}-title`}
        className="text-sm font-semibold text-foreground"
      >
        {title}
      </h3>
      {showsStatus && panel.statusBadge !== undefined && (
        <StatusBadge
          tone={panel.statusBadge.tone ?? "muted"}
          testId={`dashboard-panel-${panel.id}-status`}
        >
          {translate(panel.statusBadge.label)}
        </StatusBadge>
      )}
    </div>
  );
}

function EmbeddedScreenPanelTile({
  recordId,
  panel,
  target,
  translate,
}: {
  readonly panel: DashboardScreenPanel;
  readonly target: EmbeddedScreenTarget;
  readonly recordId: string | undefined;
  readonly translate: Translate;
}): ReactNode {
  // Only a record screen takes the dashboard's bound record; other screens have no id to read.
  const entityId = target.screenType === "projectionDetail" ? recordId : undefined;
  const screenBody = (
    <KumikoScreen
      schema={target.schema}
      qn={target.qn}
      translate={translate}
      {...(entityId !== undefined && { entityId })}
    />
  );
  const label = panel.label !== undefined ? translate(panel.label) : undefined;
  const row = useDashboardRow(panel);
  const isHead = row?.actionLabel !== undefined;
  if (panel.chromeless !== true && !isHead) {
    return (
      <PanelFrame panelId={panel.id} className="min-w-0">
        {label !== undefined ? <SectionCard title={label}>{screenBody}</SectionCard> : screenBody}
      </PanelFrame>
    );
  }
  // The tile owns the section head, so the embedded form drops its own title block.
  const titleKey = screenTitleKey(target.screenId);
  const translatedTitle = translate(titleKey);
  const title = label ?? (translatedTitle === titleKey ? target.screenId : translatedTitle);
  const description = embeddedDescription(target.description, translate);
  const body = (
    <>
      {description !== undefined && (
        <p
          data-testid={`dashboard-panel-${panel.id}-description`}
          className="mt-1 text-sm text-muted-foreground"
        >
          {description}
        </p>
      )}
      <div className="mt-3">
        <EmbeddedFormProvider>
          <EmbeddedScreenProvider>{screenBody}</EmbeddedScreenProvider>
        </EmbeddedFormProvider>
      </div>
    </>
  );
  return (
    <PanelFrame panelId={panel.id} className={TILE_CLASSES}>
      {isHead ? (
        <PanelRowHead panel={panel} title={title} row={row} translate={translate} />
      ) : (
        <PanelHeading panel={panel} title={title} showsStatus translate={translate} />
      )}
      {(!isHead || row?.isOpen === true) && body}
    </PanelFrame>
  );
}

/** A folding panel's head: name, state and the one button. Without a row the state is still loading. */
function PanelRowHead({
  panel,
  title,
  row,
  translate,
}: {
  readonly panel: DashboardScreenPanel;
  readonly title: string;
  readonly row: DashboardRow | undefined;
  readonly translate: Translate;
}): ReactNode {
  const { Button, Text } = usePrimitives();
  const t = useTranslation();
  const release = row?.release;
  // A head that disappears (its state changed) must not leave its row open behind it.
  useEffect(() => () => release?.(panel.id), [release, panel.id]);
  const action =
    row?.actionLabel === undefined
      ? undefined
      : row.isOpen
        ? t("kumiko.dialog.close")
        : translate(row.actionLabel);
  // Open, the embedded screen's own description takes over.
  const hint =
    panel.collapsed?.hint !== undefined && row?.isOpen !== true
      ? translate(panel.collapsed.hint)
      : undefined;
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <PanelHeading
          panel={panel}
          title={title}
          showsStatus={row !== undefined}
          translate={translate}
        />
        {hint !== undefined && <Text variant="muted">{hint}</Text>}
      </div>
      {action === undefined ? (
        <Text variant="muted">{t("kumiko.widget.loading")}</Text>
      ) : (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          expanded={row?.isOpen === true}
          ariaLabel={`${action}: ${title}`}
          testId={`dashboard-panel-${panel.id}-toggle`}
          onClick={row?.toggle}
        >
          {action}
        </Button>
      )}
    </div>
  );
}

const TILE_CLASSES = "min-w-0 border-t border-border pt-6 first:border-t-0 first:pt-0";

// Own component so the target lookup (a hook) only runs for panels that actually fall back.
function FallbackScreenPanelTile({
  panel,
  fallback,
  featureName,
  recordId,
  translate,
}: {
  readonly panel: DashboardScreenPanel;
  readonly fallback: string;
  readonly featureName: string;
  readonly recordId: string | undefined;
  readonly translate: Translate;
}): ReactNode {
  const target = useEmbeddedScreen(featureName, fallback);
  if (target === undefined) return null;
  return (
    <EmbeddedScreenPanelTile
      panel={panel}
      target={target}
      recordId={recordId}
      translate={translate}
    />
  );
}

export function ScreenPanelTile({
  panel,
  featureName,
  recordId,
  translate,
}: {
  readonly panel: DashboardScreenPanel;
  readonly featureName: string;
  readonly recordId: string | undefined;
  readonly translate: Translate;
}): ReactNode {
  const visibleWhen = panel.visibleWhen;
  const visibility = useContext(VisibilityQueryContext).get(
    visibleWhen !== undefined ? visibilityGate(visibleWhen.query, NO_GATE_PAYLOAD).key : "",
  );
  const target = useEmbeddedScreen(featureName, panel.screen);
  const verdict = visibleWhen === undefined ? "visible" : evalVisibleWhen(visibleWhen, visibility);
  const row = useDashboardRow(panel);
  const label = panel.label !== undefined ? translate(panel.label) : panel.id;
  // Nothing while the gate loads: a fallback that flashes before the real panel flickers.
  // A folded row is the exception: it says that it loads instead of looking switched off.
  if (verdict === "loading") {
    if (row?.isLead !== true || target === undefined) return null;
    return (
      <PanelFrame panelId={panel.id} className={TILE_CLASSES}>
        <PanelRowHead panel={panel} title={label} row={undefined} translate={translate} />
      </PanelFrame>
    );
  }
  if (verdict !== "visible" && panel.fallback !== undefined) {
    return (
      <FallbackScreenPanelTile
        panel={panel}
        fallback={panel.fallback}
        featureName={featureName}
        recordId={recordId}
        translate={translate}
      />
    );
  }
  if (target === undefined) return null;
  // A failed gate query must not silently drop the panel: on the
  // account-security page that would hide every MFA enable/disable path.
  if (verdict === "error" && visibility?.error) {
    // Heads of one row share the state query; the lead reports its failure once.
    if (row !== undefined && !row.isLead) return null;
    return (
      <PanelFrame panelId={panel.id} className="min-w-0">
        <PanelError
          label={label}
          error={visibility.error}
          onRetry={() => void visibility.refetch()}
        />
      </PanelFrame>
    );
  }
  if (verdict !== "visible") return null;
  if (row !== undefined && row.actionLabel === undefined && !row.isOpen) return null;
  return (
    <EmbeddedScreenPanelTile
      panel={panel}
      target={target}
      recordId={recordId}
      translate={translate}
    />
  );
}
