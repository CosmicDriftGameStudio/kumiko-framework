import {
  useAppFeatures,
  useDisclosure,
  useLocale,
  usePrimitives,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { DetailList } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import { attachmentRefByLabel } from "../attachments.ts";
import { displayCallReferences } from "../call-references.ts";
import {
  formatPreviewDate,
  isLongPreviewBody,
  keyedPreviewRows,
  type PreviewRow,
} from "../lib/preview-rows.ts";
import { proposalFieldRows } from "../lib/proposal-fields.ts";
import { formTargetForProposal } from "../lib/screen-for-proposal.ts";
import { translateOrFallback } from "../lib/translate.ts";
import { formPrefillValues, proposedFieldValues } from "../lib/turn-input-values.ts";
import type { AgentConsequencePreview, ProposedToolCall } from "../types.ts";
import { useIsDockedPresentation } from "./agent-presentation.tsx";
import { useAgentState } from "./agent-provider.tsx";
import { useAgentClientTools } from "./client-tools.ts";

export function AttachmentValue({
  value,
  fileRefId,
}: {
  readonly value: string;
  readonly fileRefId: string | undefined;
}) {
  if (fileRefId === undefined) return <>{value}</>;
  return (
    <span className="inline-flex items-center gap-2">
      <img
        src={`/api/files/${encodeURIComponent(fileRefId)}`}
        alt=""
        data-testid="ai-agent-attachment-thumbnail"
        className="h-8 w-8 rounded object-cover"
      />
      {value}
    </span>
  );
}

const RAW_RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The call's fields as the card shows them; a value that is an earlier step's record names that step. */
export function useStepFields(call: ProposedToolCall, positions: ReadonlyMap<string, number>) {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { turns } = useAgentState();
  const input = displayCallReferences(call.input, (toolCallId) =>
    t("ai-agent:ui.stepResultOf", { position: positions.get(toolCallId) ?? "?" }),
  );
  const rows = proposalFieldRows(
    call.handlerQn,
    input,
    t,
    call.current,
    call.entity,
    call.references,
    {
      locale,
      attachments: attachmentRefByLabel(turns),
    },
  );
  const thumbnails = rows.flatMap((row) =>
    [
      ...(row.thumbnailFileRefId === undefined ? [] : [row.thumbnailFileRefId]),
      ...(row.thumbnailFileRefIds ?? []),
    ].map((fileRefId, index) => ({ id: `${row.id}.${index}`, fileRefId })),
  );
  const detailRows = rows.map(
    ({ previous, value, children, thumbnailFileRefId, thumbnailFileRefIds, ...row }) => ({
      ...row,
      value:
        children !== undefined && children.length > 0 ? (
          <ul className="ml-4 list-disc" data-testid={`ai-agent-proposal-nested-${row.id}`}>
            {children.map((child) => (
              <li key={child.id}>
                {child.label}: {child.value}
              </li>
            ))}
          </ul>
        ) : previous === undefined ? (
          <AttachmentValue value={value} fileRefId={thumbnailFileRefId} />
        ) : (
          <>
            <span className="text-muted-foreground">{previous}</span>
            {" → "}
            <span className="font-semibold">{value}</span>
          </>
        ),
    }),
  );
  // Same source as the details, shortened to the first few plain values for the one-line summary. A referenced record is already named by the step subject, and an unresolved id says nothing.
  const summary = rows
    .filter(
      (row) =>
        row.value.length > 0 &&
        (row.children === undefined || row.children.length === 0) &&
        call.references?.[row.id] === undefined &&
        !RAW_RECORD_ID.test(row.value),
    )
    .slice(0, 3)
    .map((row) => row.value)
    .join(" · ");
  return { input, detailRows, thumbnails, summary };
}

export function CostLine({ call }: { readonly call: ProposedToolCall }): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  if (call.cost === undefined) return null;
  return (
    <div
      className="text-xs text-muted-foreground"
      data-testid={`ai-agent-proposal-cost-${call.toolCallId}`}
    >
      {t("ai-agent:ui.costEstimate", {
        amount: new Intl.NumberFormat(locale).format(call.cost.amount),
        unit: translateOrFallback(t, call.cost.unit, call.cost.unit),
      })}
    </div>
  );
}

export function StepDetails({
  call,
  positions,
  forceOpen = false,
  hideToggle = false,
  onOpenForm,
}: {
  readonly call: ProposedToolCall;
  readonly positions: ReadonlyMap<string, number>;
  readonly forceOpen?: boolean;
  /** The caller draws its own toggle and drives the body through forceOpen. */
  readonly hideToggle?: boolean;
  readonly onOpenForm?: () => void;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const features = useAppFeatures();
  const { openForm } = useAgentClientTools();
  const toggled = useDisclosure();
  const details = { ...toggled, open: toggled.open || forceOpen };
  const { detailRows } = useStepFields(call, positions);
  const formTarget = formTargetForProposal(features, call.handlerQn, call.input);
  if (detailRows.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {hideToggle ? null : (
        <Button
          type="button"
          variant="link"
          className="self-start"
          expanded={details.open}
          iconEnd={details.open ? "chevron-up" : "chevron-down"}
          onClick={details.onToggle}
          testId={`ai-agent-step-details-${call.toolCallId}`}
        >
          {t("ai-agent:ui.stepDetails")}
        </Button>
      )}
      {details.open ? (
        <div data-testid={`ai-agent-proposal-fields-${call.toolCallId}`}>
          <DetailList rows={detailRows} />
          {formTarget ? (
            <Button
              type="button"
              variant="link"
              onClick={() => {
                openForm(
                  formTarget.screenId,
                  formPrefillValues(proposedFieldValues(call.input)),
                  formTarget.entityId,
                );
                onOpenForm?.();
              }}
              testId={`ai-agent-proposal-openform-${call.toolCallId}`}
            >
              {t("ai-agent:ui.stepOpenForm")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function StepThumbnails({
  call,
  positions,
}: {
  readonly call: ProposedToolCall;
  readonly positions: ReadonlyMap<string, number>;
}) {
  const { thumbnails } = useStepFields(call, positions);
  if (thumbnails.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {thumbnails.map((thumbnail) => (
        <img
          key={thumbnail.id}
          src={`/api/files/${encodeURIComponent(thumbnail.fileRefId)}`}
          alt=""
          data-testid="ai-agent-plan-step-thumbnail"
          className="size-12 rounded object-cover"
        />
      ))}
    </div>
  );
}

export function StepMarker({
  children,
  tone = "neutral",
}: {
  readonly children: ReactNode;
  readonly tone?: "neutral" | "ok" | "bad";
}) {
  const toneClass =
    tone === "ok"
      ? "bg-status-ok-surface text-status-ok"
      : tone === "bad"
        ? "bg-status-bad-surface text-status-bad"
        : "bg-muted text-muted-foreground";
  return (
    <span
      className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${toneClass}`}
    >
      {children}
    </span>
  );
}

export function PreviewRows({
  testIdBase,
  turnId,
  preview,
}: {
  readonly testIdBase: string;
  readonly turnId: string;
  readonly preview: AgentConsequencePreview | undefined;
}) {
  const locale = useLocale().locale();
  const docked = useIsDockedPresentation();
  if (preview === undefined) return null;
  return (
    <div
      className={
        docked
          ? "flex flex-col gap-2"
          : "flex flex-col gap-2 rounded-md border bg-muted/40 px-3 py-2"
      }
      data-testid={`${testIdBase}-${turnId}`}
    >
      {keyedPreviewRows(preview.rows).map(({ key, row }, index) => (
        <PreviewRowView
          key={key}
          testIdBase={testIdBase}
          turnId={turnId}
          index={index}
          row={row}
          locale={locale}
        />
      ))}
    </div>
  );
}

function PreviewRowView({
  testIdBase,
  turnId,
  index,
  row,
  locale,
}: {
  readonly testIdBase: string;
  readonly turnId: string;
  readonly index: number;
  readonly row: PreviewRow;
  readonly locale: string;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const [expanded, setExpanded] = useState(false);
  const docked = useIsDockedPresentation();
  const isLong = isLongPreviewBody(row.body);
  return (
    <div className="flex flex-col gap-0.5" data-testid={`${testIdBase}-row-${turnId}-${index}`}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={docked ? "text-[13px] text-muted-foreground" : "font-medium"}>
          {row.heading}
        </span>
        {row.date !== undefined ? (
          <span className="text-xs text-muted-foreground">
            {formatPreviewDate(row.date, locale)}
          </span>
        ) : null}
      </div>
      <p
        className={`whitespace-pre-line ${docked ? "font-medium" : ""} ${isLong && !expanded ? (docked ? "line-clamp-2" : "line-clamp-3") : ""}`}
      >
        {row.body}
      </p>
      {isLong ? (
        <Button
          type="button"
          variant="link"
          className="self-start"
          expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          testId={`${testIdBase}-toggle-${turnId}-${index}`}
        >
          {t(expanded ? "ai-agent:ui.previewShowLess" : "ai-agent:ui.previewShowAll")}
        </Button>
      ) : null}
    </div>
  );
}
