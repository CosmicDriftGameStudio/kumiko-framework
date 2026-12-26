import { useAppFeatures, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { useState } from "react";
import { callTitle } from "../lib/handler-label.ts";
import { isPlanSelectable } from "../lib/plan-selection.ts";
import { planTitleOf, proposedRecordName, stepPositions, stepSubject } from "../lib/plan-steps.ts";
import type { ApprovalBlock } from "../lib/preview-rows.ts";
import type { ProposedToolCall } from "../types.ts";
import { BOARD_PRIMARY_BUTTON_CLASS, BOARD_SECONDARY_BUTTON_CLASS } from "./agent-presentation.tsx";
import { ApprovalBlockNotice } from "./approval-block-notice.tsx";
import { hasChangeRequest, PlanChangeForm } from "./plan-card.tsx";
import { StepConfidence } from "./step-confidence.tsx";
import {
  CostLine,
  PreviewRows,
  StepDetails,
  StepMarker,
  StepThumbnails,
  useStepFields,
} from "./step-parts.tsx";

function hasOwnDetails(call: ProposedToolCall): boolean {
  return call.preview !== undefined || call.cost !== undefined;
}

// The app's detail line already says what the step does, so its raw fields would only repeat it; reviewing lists them anyway.
function showsRawFields(call: ProposedToolCall, reviewing: boolean): boolean {
  return call.stepDetail === undefined || reviewing;
}

function DockedStepBody({
  call,
  positions,
  reviewing,
}: {
  readonly call: ProposedToolCall;
  readonly positions: ReadonlyMap<string, number>;
  readonly reviewing: boolean;
}) {
  return (
    <>
      <PreviewRows
        testIdBase="ai-agent-plan-step-preview"
        turnId={call.toolCallId}
        preview={call.preview}
      />
      <StepThumbnails call={call} positions={positions} />
      <CostLine call={call} />
      {showsRawFields(call, reviewing) ? (
        <StepDetails call={call} positions={positions} forceOpen hideToggle />
      ) : null}
    </>
  );
}

function DockedPlanStep({
  call,
  position,
  positions,
  reviewing,
  selection,
}: {
  readonly call: ProposedToolCall;
  readonly position: number;
  readonly positions: ReadonlyMap<string, number>;
  readonly reviewing: boolean;
  readonly selection:
    | {
        readonly checked: boolean;
        readonly disabled: boolean;
        readonly onChange: (checked: boolean) => void;
      }
    | undefined;
}) {
  const t = useTranslation();
  const features = useAppFeatures();
  const { Button, Field, Input } = usePrimitives();
  const [previewOpen, setPreviewOpen] = useState(false);
  const { detailRows, thumbnails } = useStepFields(call, positions);
  const title = callTitle(features, call, t);
  const subtitle = call.stepDetail ?? stepSubject(call) ?? proposedRecordName(call);
  const hasDetails =
    hasOwnDetails(call) ||
    (showsRawFields(call, false) && detailRows.length > 0) ||
    thumbnails.length > 0;
  const open = reviewing || previewOpen;
  const testId = `ai-agent-plan-step-${call.toolCallId}`;
  const checkboxId = `${testId}-check`;
  return (
    <li
      className="grid grid-cols-[18px_minmax(0,1fr)_auto] items-start gap-2.5 border-t px-3 py-[9px] text-[13px]"
      data-testid={testId}
    >
      {selection === undefined ? (
        <StepMarker>{position}</StepMarker>
      ) : (
        <Field id={checkboxId} label={title} hideLabel layout="inline">
          <Input
            kind="boolean"
            id={checkboxId}
            name={checkboxId}
            value={selection.checked}
            onChange={selection.onChange}
            disabled={selection.disabled}
          />
        </Field>
      )}
      <div
        className={`flex min-w-0 flex-col gap-1 ${selection === undefined || selection.checked ? "" : "opacity-60"}`}
      >
        <b className="block font-medium">{title}</b>
        {subtitle === undefined ? null : (
          <small className="block text-xs text-muted-foreground">{subtitle}</small>
        )}
        {open ? <DockedStepBody call={call} positions={positions} reviewing={reviewing} /> : null}
      </div>
      <div className="flex flex-col items-end gap-1">
        <StepConfidence call={call} />
        {hasDetails && !reviewing ? (
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-xs"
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

function PlanApproveButtonOrBlock({
  turnId,
  block,
  selectedCount,
  disabled,
  onApprove,
}: {
  readonly turnId: string;
  readonly block: ApprovalBlock | undefined;
  readonly selectedCount: number;
  readonly disabled: boolean;
  readonly onApprove: () => void;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  if (block !== undefined) return <ApprovalBlockNotice turnId={turnId} block={block} />;
  return (
    <Button
      type="button"
      className={BOARD_PRIMARY_BUTTON_CLASS}
      onClick={onApprove}
      disabled={disabled || selectedCount === 0}
      testId={`ai-agent-plan-approve-${turnId}`}
    >
      {t(selectedCount === 1 ? "ai-agent:ui.planApproveOne" : "ai-agent:ui.planApproveSelected", {
        count: selectedCount,
      })}
    </Button>
  );
}

function DockedPlanFooter({
  turnId,
  selectable,
  selectedCount,
  noneDeclined,
  pending,
  canAlwaysApprove,
  block,
  error,
  reviewing,
  onToggleReviewing,
  onApprove,
  onAlways,
  onChange,
  onCancel,
}: {
  readonly turnId: string;
  readonly selectable: boolean;
  readonly selectedCount: number;
  readonly noneDeclined: boolean;
  readonly pending: boolean;
  readonly canAlwaysApprove: boolean;
  readonly block: ApprovalBlock | undefined;
  readonly error: string | undefined;
  readonly reviewing: boolean;
  readonly onToggleReviewing: () => void;
  readonly onApprove: () => void;
  readonly onAlways: () => void;
  readonly onChange: (prompt: string) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslation();
  const { Button, Dialog } = usePrimitives();
  const [changing, setChanging] = useState(false);
  const [changeText, setChangeText] = useState("");
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const changeRequested = reviewing && changing && hasChangeRequest(changeText);
  // Closing the review hides the change form; a kept text would then lock Approve invisibly.
  const discardChangeAndToggleReviewing = () => {
    setChanging(false);
    setChangeText("");
    onToggleReviewing();
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2.5">
      <PlanApproveButtonOrBlock
        turnId={turnId}
        block={block}
        selectedCount={selectedCount}
        disabled={pending || changeRequested}
        onApprove={onApprove}
      />
      <Button
        type="button"
        variant="secondary"
        className={BOARD_SECONDARY_BUTTON_CLASS}
        onClick={() => {
          if (changeRequested) setConfirmDiscardOpen(true);
          else discardChangeAndToggleReviewing();
        }}
        pressed={reviewing}
        disabled={pending}
        testId={`ai-agent-plan-review-${turnId}`}
      >
        {t("ai-agent:ui.planReviewEach")}
      </Button>
      {selectable ? (
        <p className="w-full text-[11.5px] text-muted-foreground">
          {t("ai-agent:ui.planBulkNote")}
        </p>
      ) : null}
      {reviewing ? (
        <>
          {changing ? (
            <div className="w-full">
              <PlanChangeForm
                turnId={turnId}
                pending={pending}
                changeText={changeText}
                onChangeTextChange={setChangeText}
                onChange={onChange}
              />
            </div>
          ) : null}
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-xs"
            onClick={() => setChanging(true)}
            disabled={pending || changing}
            testId={`ai-agent-plan-change-${turnId}`}
          >
            {t("ai-agent:ui.planChange")}
          </Button>
          {canAlwaysApprove && block === undefined && noneDeclined ? (
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-xs"
              onClick={onAlways}
              disabled={pending || changeRequested}
              testId={`ai-agent-plan-approve-always-${turnId}`}
            >
              {t("ai-agent:ui.proposalAlwaysApprove")}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-xs"
            onClick={onCancel}
            disabled={pending}
            testId={`ai-agent-plan-cancel-${turnId}`}
          >
            {t("ai-agent:ui.planCancel")}
          </Button>
        </>
      ) : null}
      {error === undefined ? null : (
        <p className="w-full text-status-bad" data-testid={`ai-agent-proposal-error-${turnId}`}>
          {error}
        </p>
      )}
      <Dialog
        open={confirmDiscardOpen}
        onOpenChange={setConfirmDiscardOpen}
        title={t("kumiko.drawer.discard.title")}
        description={t("kumiko.drawer.discard.body")}
        confirmLabel={t("kumiko.drawer.discard.confirm")}
        cancelLabel={t("kumiko.drawer.discard.cancel")}
        variant="danger"
        initialFocus="cancel"
        onConfirm={discardChangeAndToggleReviewing}
        testId={`ai-agent-plan-change-discard-${turnId}`}
      />
    </div>
  );
}

export function DockedPlanApproval({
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
  const [reviewing, setReviewing] = useState(false);
  const positions = stepPositions(calls);
  const selectable = isPlanSelectable(calls);
  const selectedCount = selectable ? calls.length - declinedIds.size : calls.length;
  const heading = planTitleOf(calls) ?? t("ai-agent:ui.planHeading");
  return (
    <div className="ai-agent-plan-card" data-testid={`ai-agent-plan-${turnId}`}>
      <div className="flex items-center justify-between gap-2 border-b px-3 py-[11px]">
        <b className="font-semibold">{heading}</b>
        <small className="text-xs text-muted-foreground">
          {t(calls.length === 1 ? "ai-agent:ui.planStepCountOne" : "ai-agent:ui.planStepCount", {
            count: calls.length,
          })}
        </small>
      </div>
      <ol className="flex flex-col">
        {calls.map((call, index) => (
          <DockedPlanStep
            key={call.toolCallId}
            call={call}
            position={index + 1}
            positions={positions}
            reviewing={reviewing}
            selection={
              selectable
                ? {
                    checked: !declinedIds.has(call.toolCallId),
                    disabled: pending,
                    onChange: (checked) => onToggleStep(call.toolCallId, checked),
                  }
                : undefined
            }
          />
        ))}
      </ol>
      <DockedPlanFooter
        turnId={turnId}
        selectable={selectable}
        selectedCount={selectedCount}
        noneDeclined={declinedIds.size === 0}
        pending={pending}
        canAlwaysApprove={canAlwaysApprove}
        block={block}
        error={error}
        reviewing={reviewing}
        onToggleReviewing={() => setReviewing((current) => !current)}
        onApprove={onApprove}
        onAlways={onAlways}
        onChange={onChange}
        onCancel={onCancel}
      />
    </div>
  );
}
