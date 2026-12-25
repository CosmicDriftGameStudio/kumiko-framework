import { useAppFeatures, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { useState } from "react";
import { callTitle } from "../lib/handler-label.ts";
import { isPlanSelectable } from "../lib/plan-selection.ts";
import { planTitleOf, stepPositions, stepSubject } from "../lib/plan-steps.ts";
import type { ApprovalBlock } from "../lib/preview-rows.ts";
import type { ProposedToolCall } from "../types.ts";
import { ApprovalBlockNotice } from "./approval-block-notice.tsx";
import { StepConfidence } from "./step-confidence.tsx";
import {
  CostLine,
  PreviewRows,
  StepDetails,
  StepMarker,
  StepThumbnails,
  useStepFields,
} from "./step-parts.tsx";

function isCreateHandlerQn(handlerQn: string): boolean {
  return handlerQn.split(":").at(-1) === "create";
}

function StepMarkerOrCheckbox({
  call,
  position,
  selection,
}: {
  readonly call: ProposedToolCall;
  readonly position: number;
  readonly selection: StepSelection | undefined;
}) {
  const t = useTranslation();
  const features = useAppFeatures();
  const { Field, Input } = usePrimitives();
  if (selection === undefined) return <StepMarker>{position}</StepMarker>;
  const checkboxId = `ai-agent-plan-step-check-${call.toolCallId}`;
  return (
    <Field id={checkboxId} label={callTitle(features, call, t)} layout="inline" hideLabel>
      <Input
        kind="boolean"
        id={checkboxId}
        name={checkboxId}
        value={selection.checked}
        onChange={selection.onChange}
        disabled={selection.disabled}
      />
    </Field>
  );
}

function StepSummary({
  call,
  summary,
}: {
  readonly call: ProposedToolCall;
  readonly summary: string;
}) {
  if (call.stepDetail !== undefined || summary.length === 0) return null;
  return (
    <span
      className="line-clamp-2 text-xs text-muted-foreground"
      data-testid={`ai-agent-plan-summary-${call.toolCallId}`}
    >
      {summary}
    </span>
  );
}

function previewHidesContent(
  call: ProposedToolCall,
  selection: StepSelection | undefined,
  fieldsBehindPreview: boolean,
  fieldCount: number,
): boolean {
  const hasClosedPreview = selection !== undefined && call.preview !== undefined;
  return hasClosedPreview || (fieldsBehindPreview && fieldCount > 0);
}

function PlanStep({
  call,
  position,
  positions,
  selection,
  showDetails,
}: {
  readonly call: ProposedToolCall;
  readonly position: number;
  readonly positions: ReadonlyMap<string, number>;
  readonly selection: StepSelection | undefined;
  readonly showDetails: boolean;
}) {
  const t = useTranslation();
  const features = useAppFeatures();
  const { Button } = usePrimitives();
  const subtitle = call.stepDetail ?? stepSubject(call);
  const { detailRows, summary } = useStepFields(call, positions);
  const [previewOpen, setPreviewOpen] = useState(false);
  const open = previewOpen || showDetails;
  // "Review each" reaches the raw fields under an app's detail line; without checkboxes the preview has to.
  const fieldsBehindPreview = call.stepDetail === undefined || selection === undefined;
  const hasPreviewButton =
    !showDetails && previewHidesContent(call, selection, fieldsBehindPreview, detailRows.length);
  return (
    <li
      data-testid={`ai-agent-plan-step-${call.toolCallId}`}
      className="flex gap-3 border-t px-3 py-3 first:border-t-0"
    >
      <StepMarkerOrCheckbox call={call} position={position} selection={selection} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-semibold">{callTitle(features, call, t)}</span>
        {subtitle !== undefined ? <span className="text-muted-foreground">{subtitle}</span> : null}
        <StepSummary call={call} summary={summary} />
        {open || selection === undefined ? (
          <PreviewRows
            testIdBase="ai-agent-plan-step-preview"
            turnId={call.toolCallId}
            preview={call.preview}
          />
        ) : null}
        <StepThumbnails call={call} positions={positions} />
        <CostLine call={call} />
        <StepDetails
          call={call}
          positions={positions}
          forceOpen={showDetails || (previewOpen && fieldsBehindPreview)}
          hideToggle
        />
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <StepConfidence call={call} />
        {hasPreviewButton ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            expanded={open}
            onClick={() => setPreviewOpen((current) => !current)}
            testId={`ai-agent-step-details-${call.toolCallId}`}
          >
            {t("ai-agent:ui.stepPreview")}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

type StepSelection = {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
};

function PlanHeader({
  turnId,
  title,
  stepCount,
}: {
  readonly turnId: string;
  readonly title: string;
  readonly stepCount: number;
}) {
  const t = useTranslation();
  return (
    <div className="flex items-baseline justify-between gap-3 border-b bg-muted px-3 py-2.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      <span
        className="shrink-0 text-xs text-muted-foreground"
        data-testid={`ai-agent-plan-count-${turnId}`}
      >
        {t(stepCount === 1 ? "ai-agent:ui.planStepCountOne" : "ai-agent:ui.planStepCount", {
          count: stepCount,
        })}
      </span>
    </div>
  );
}

// The text lives in the footer: while it holds a request, approving would run the old plan and drop it.
export function hasChangeRequest(changeText: string): boolean {
  return changeText.trim().length > 0;
}

export function PlanChangeForm({
  turnId,
  pending,
  changeText,
  onChangeTextChange,
  onChange,
}: {
  readonly turnId: string;
  readonly pending: boolean;
  readonly changeText: string;
  readonly onChangeTextChange: (text: string) => void;
  readonly onChange: (prompt: string) => void;
}) {
  const t = useTranslation();
  const { Button, Field, Input } = usePrimitives();
  const changeLabel = t("ai-agent:ui.planChangePlaceholder");
  const submitChange = () => {
    const prompt = changeText.trim();
    if (prompt.length > 0 && !pending) onChange(prompt);
  };
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-end gap-2">
        <Field id={`ai-agent-plan-change-${turnId}`} label={changeLabel} hideLabel>
          <Input
            kind="text"
            id={`ai-agent-plan-change-${turnId}`}
            name={`ai-agent-plan-change-${turnId}`}
            value={changeText}
            onChange={onChangeTextChange}
            placeholder={changeLabel}
            disabled={pending}
          />
        </Field>
        <Button
          type="button"
          onClick={submitChange}
          disabled={pending || !hasChangeRequest(changeText)}
          testId={`ai-agent-plan-change-send-${turnId}`}
        >
          {t("ai-agent:ui.planChangeSend")}
        </Button>
      </div>
      {hasChangeRequest(changeText) ? (
        <span
          className="text-xs text-muted-foreground"
          data-testid={`ai-agent-plan-change-send-first-${turnId}`}
        >
          {t("ai-agent:ui.planChangeSendFirst")}
        </span>
      ) : null}
    </div>
  );
}

function PlanApproveAction({
  turnId,
  calls,
  declinedIds,
  pending,
  changeRequested,
  onApprove,
}: {
  readonly turnId: string;
  readonly calls: readonly ProposedToolCall[];
  readonly declinedIds: ReadonlySet<string>;
  readonly pending: boolean;
  readonly changeRequested: boolean;
  readonly onApprove: () => void;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const selectable = isPlanSelectable(calls);
  const chosenCount = calls.length - declinedIds.size;
  const approveLabel = selectable
    ? t(chosenCount === 1 ? "ai-agent:ui.planApproveOne" : "ai-agent:ui.planApproveSelected", {
        count: chosenCount,
      })
    : calls.every((call) => isCreateHandlerQn(call.handlerQn))
      ? t("ai-agent:ui.planCreate")
      : t("ai-agent:ui.planApply");
  return (
    <Button
      type="button"
      className="whitespace-nowrap"
      onClick={onApprove}
      disabled={pending || changeRequested || (selectable && chosenCount === 0)}
      testId={`ai-agent-plan-approve-${turnId}`}
    >
      {approveLabel}
    </Button>
  );
}

function PlanFooter({
  turnId,
  calls,
  declinedIds,
  pending,
  canAlwaysApprove,
  block,
  reviewEach,
  onToggleReviewEach,
  onApprove,
  onAlways,
  onChange,
  onCancel,
}: {
  readonly turnId: string;
  readonly calls: readonly ProposedToolCall[];
  readonly declinedIds: ReadonlySet<string>;
  readonly pending: boolean;
  readonly canAlwaysApprove: boolean;
  readonly block: ApprovalBlock | undefined;
  readonly reviewEach: boolean;
  readonly onToggleReviewEach: () => void;
  readonly onApprove: () => void;
  readonly onAlways: () => void;
  readonly onChange: (prompt: string) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const [changing, setChanging] = useState(false);
  const [changeText, setChangeText] = useState("");
  const changeRequested = changing && hasChangeRequest(changeText);
  const selectable = isPlanSelectable(calls);

  return (
    <div className="flex w-full flex-col gap-2 px-3">
      {changing ? (
        <PlanChangeForm
          turnId={turnId}
          pending={pending}
          changeText={changeText}
          onChangeTextChange={setChangeText}
          onChange={onChange}
        />
      ) : null}
      <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
        {block === undefined ? null : <ApprovalBlockNotice turnId={turnId} block={block} />}
        {block !== undefined ? null : (
          <PlanApproveAction
            turnId={turnId}
            calls={calls}
            declinedIds={declinedIds}
            pending={pending}
            changeRequested={changeRequested}
            onApprove={onApprove}
          />
        )}
        {selectable ? (
          <Button
            type="button"
            variant="secondary"
            className="whitespace-nowrap"
            expanded={reviewEach}
            onClick={() => onToggleReviewEach()}
            testId={`ai-agent-plan-review-each-${turnId}`}
          >
            {t("ai-agent:ui.planReviewEach")}
          </Button>
        ) : null}
      </div>
      {selectable ? (
        <span
          className="text-xs text-muted-foreground"
          data-testid={`ai-agent-plan-bulk-note-${turnId}`}
        >
          {t("ai-agent:ui.planBulkNote")}
        </span>
      ) : null}
      <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-1">
        <Button
          type="button"
          variant="link"
          size="sm"
          className="whitespace-nowrap"
          onClick={() => setChanging(true)}
          disabled={pending || changing}
          testId={`ai-agent-plan-change-${turnId}`}
        >
          {t("ai-agent:ui.planChange")}
        </Button>
        <Button
          type="button"
          variant="link"
          size="sm"
          className="whitespace-nowrap"
          onClick={onCancel}
          disabled={pending}
          testId={`ai-agent-plan-cancel-${turnId}`}
        >
          {t("ai-agent:ui.planCancel")}
        </Button>
        {canAlwaysApprove && block === undefined && declinedIds.size === 0 ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="whitespace-nowrap"
            onClick={onAlways}
            disabled={pending || changeRequested}
            testId={`ai-agent-plan-approve-always-${turnId}`}
          >
            {t("ai-agent:ui.proposalAlwaysApprove")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function PlanApproval({
  turnId,
  calls,
  declinedIds,
  onToggleStep,
  pending,
  canAlwaysApprove,
  block,
  error,
  onApprove,
  onAlways,
  onChange,
  onCancel,
}: {
  readonly turnId: string;
  readonly calls: readonly ProposedToolCall[];
  readonly declinedIds: ReadonlySet<string>;
  readonly onToggleStep: (toolCallId: string, checked: boolean) => void;
  readonly pending: boolean;
  readonly canAlwaysApprove: boolean;
  readonly block: ApprovalBlock | undefined;
  readonly error: string | undefined;
  readonly onApprove: () => void;
  readonly onAlways: () => void;
  readonly onChange: (prompt: string) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslation();
  const { Card } = usePrimitives();
  const positions = stepPositions(calls);
  const selectable = isPlanSelectable(calls);
  const [reviewEach, setReviewEach] = useState(false);

  return (
    <Card
      options={{ padded: false, radius: "lg", footerInset: false }}
      slots={{
        header: (
          <PlanHeader
            turnId={turnId}
            title={planTitleOf(calls) ?? t("ai-agent:ui.planHeading")}
            stepCount={calls.length}
          />
        ),
        footer: (
          <PlanFooter
            turnId={turnId}
            calls={calls}
            declinedIds={declinedIds}
            pending={pending}
            canAlwaysApprove={canAlwaysApprove}
            block={block}
            reviewEach={reviewEach}
            onToggleReviewEach={() => setReviewEach((open) => !open)}
            onApprove={onApprove}
            onAlways={onAlways}
            onChange={onChange}
            onCancel={onCancel}
          />
        ),
      }}
      testId={`ai-agent-plan-${turnId}`}
    >
      <div className="flex flex-col text-sm">
        <ol className="flex max-h-96 flex-col overflow-y-auto">
          {calls.map((call, index) => (
            <PlanStep
              key={call.toolCallId}
              call={call}
              position={index + 1}
              positions={positions}
              selection={
                selectable
                  ? {
                      checked: !declinedIds.has(call.toolCallId),
                      disabled: pending,
                      onChange: (checked) => onToggleStep(call.toolCallId, checked),
                    }
                  : undefined
              }
              showDetails={reviewEach}
            />
          ))}
        </ol>
        {error !== undefined ? (
          <div
            className="border-t px-3 py-2.5 text-status-bad"
            data-testid={`ai-agent-proposal-error-${turnId}`}
          >
            {error}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
