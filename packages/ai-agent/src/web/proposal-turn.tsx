import {
  useAppFeatures,
  useLocale,
  useMutation,
  useNav,
  usePrimitives,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { Icon } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import { isCallResultReference } from "../call-references.ts";
import { APPROVE_ALWAYS_QN, APPROVE_QN, REJECT_QN } from "../constants.ts";
import { AI_AGENT_EDIT_FEATURE_NAME } from "../edit/feature-name.ts";
import type { ApproveResult } from "../feature.ts";
import { stripDisplayControlChars } from "../label.ts";
import { callTitle, openRecordLabel } from "../lib/handler-label.ts";
import { blocksPlanSelection } from "../lib/plan-selection.ts";
import { stepPositions, stepSubject } from "../lib/plan-steps.ts";
import { approvalBlockOf } from "../lib/preview-rows.ts";
import {
  type ApprovedOutcome,
  type DecidedProposal,
  decidedProposalFromHistory,
  decidedProposalFromResults,
  isApprovedOutcome,
  isReopened,
  openTargetsOf,
  type ProposalOutcome,
  rejectedProposal,
} from "../lib/proposal-outcome.ts";
import { agentErrorText } from "../lib/reset-date-param.ts";
import { isDeleteHandlerQn } from "../lib/screen-for-proposal.ts";
import { translateOrFallback } from "../lib/translate.ts";
import { isRecordWithId } from "../record.ts";
import type {
  AgentConsequence,
  ProposalTurnPayload,
  ProposedToolCall,
  WrittenRecordKey,
} from "../types.ts";
import { BOARD_PRIMARY_BUTTON_CLASS, useIsDockedPresentation } from "./agent-presentation.tsx";
import { useAgentState } from "./agent-provider.tsx";
import { ApprovalBlockNotice } from "./approval-block-notice.tsx";
import { useAgentClientTools } from "./client-tools.ts";
import { DockedPlanApproval } from "./docked-plan-card.tsx";
import { MarkdownText } from "./markdown-text.tsx";
import { PlanApproval } from "./plan-card.tsx";
import { CostLine, PreviewRows, StepDetails, StepMarker, StepThumbnails } from "./step-parts.tsx";
import { useTurnSendContext } from "./use-agent-context.ts";

type ProposalFollowUp = "none" | "resume" | { readonly prompt: string };

export function ProposalTurn({
  turnId,
  conversationId,
  payload,
}: {
  readonly turnId: string;
  readonly conversationId: string;
  readonly payload: ProposalTurnPayload;
}) {
  const t = useTranslation();
  // payload.summary is LLM-generated — same spoofing class as the clarify
  // question; guard on the stripped value so a controls-only summary
  // renders nothing instead of an empty box.
  const summary =
    payload.summary !== undefined && stripDisplayControlChars(payload.summary).length > 0
      ? payload.summary
      : undefined;
  const approve = useMutation<ApproveResult>(APPROVE_QN);
  const approveAlways = useMutation<ApproveResult>(APPROVE_ALWAYS_QN);
  const reject = useMutation(REJECT_QN);
  const { send, turns, proposalDecisions, setProposalDecision } = useAgentState();
  const sendContext = useTurnSendContext();
  const features = useAppFeatures();
  const decidedFromHistory = decidedProposalFromHistory(
    turnId,
    payload.calls.map((call) => call.toolCallId),
    turns,
  );
  const locale = useLocale().locale();
  const docked = useIsDockedPresentation();
  // Kept here, not in the card: the card is swapped for the checklist while approving and a refused
  // approve must bring it back with the same selection.
  const [declinedIds, setDeclinedIds] = useState<ReadonlySet<string>>(new Set());
  const toggleStep = (toolCallId: string, checked: boolean) =>
    setDeclinedIds((previous) => {
      const next = new Set(previous);
      if (checked) next.delete(toolCallId);
      else next.add(toolCallId);
      return next;
    });

  const [continuedInForm, setContinuedInForm] = useState(false);

  const [onlyCall] = payload.calls;
  const consequence = payload.calls.length === 1 ? onlyCall?.consequence : undefined;
  // approve-always writes a rule for every handler in the batch server-side and refuses
  // high-risk and consequence calls, so one such call makes it unavailable for the whole card.
  const canAlwaysApprove =
    !payload.calls.some(blocksPlanSelection) &&
    features.some((feature) => feature.featureName === AI_AGENT_EDIT_FEATURE_NAME);

  const requestPayload = { conversationId, proposalTurnId: turnId };
  // From the provider, not the mutations: a card remounted while its approve runs has idle mutations.
  const tracked = proposalDecisions.get(turnId);
  const running = tracked?.status === "approving";
  const pending = running || tracked?.status === "rejecting";
  // A refusal lives in the provider too: the card that started the call may be gone when it fails.
  const errorText =
    tracked?.status === "failed" ? agentErrorText(t, locale, tracked.error) : undefined;

  const handleApprove = async (kind: ApprovedOutcome) => {
    setProposalDecision(turnId, { status: "approving" });
    // Only a partial pick names its steps; a full approval keeps the plain request.
    const partialPick =
      kind === "approved" && declinedIds.size > 0
        ? {
            toolCallIds: payload.calls
              .map((call) => call.toolCallId)
              .filter((id) => !declinedIds.has(id)),
          }
        : {};
    const result = await (kind === "approved" ? approve : approveAlways).mutate({
      ...requestPayload,
      ...partialPick,
    });
    if (!result.isSuccess) {
      setProposalDecision(turnId, { status: "failed", error: result.error });
      return;
    }
    setProposalDecision(turnId, {
      status: "decided",
      decided: decidedProposalFromResults(
        result.data.results,
        kind,
        payload.calls.map((call) => call.toolCallId),
        kind === "approved" ? declinedIds : undefined,
      ),
    });
    // The model only sees the outcome in its next run; without this the user would have to ask again.
    void send(undefined, sendContext);
  };

  // Rejecting first means the old plan can no longer be approved once the user asked for a change.
  const handleReject = async (followUp: ProposalFollowUp) => {
    setProposalDecision(turnId, { status: "rejecting" });
    const result = await reject.mutate(requestPayload);
    if (!result.isSuccess) {
      setProposalDecision(turnId, { status: "failed", error: result.error });
      return;
    }
    setProposalDecision(turnId, {
      status: "decided",
      decided: rejectedProposal(payload.calls.map((call) => call.toolCallId)),
    });
    if (followUp === "resume") void send(undefined, sendContext);
    else if (followUp !== "none") void send(followUp.prompt, sendContext);
  };

  const results = tracked?.status === "decided" ? tracked.decided : decidedFromHistory;
  const declined =
    results !== undefined &&
    payload.calls.every((call) => results.outcomes[call.toolCallId] === "rejected");

  let card: ReactNode;
  // A re-check replaced this still-open proposal by a new one, which carries the decision now.
  if (results === undefined && isReopened(turnId, turns)) {
    card = null;
  } else if (running) {
    card = <StepChecklist turnId={turnId} calls={payload.calls} results={undefined} />;
  } else if (results !== undefined && declined) {
    card = continuedInForm ? (
      <p className="text-sm">{t("ai-agent:ui.continuedInForm")}</p>
    ) : (
      <DeclinedLine
        turnId={turnId}
        postponed={consequence !== undefined || onlyCall?.notesUnavailable === true}
      />
    );
  } else if (results !== undefined) {
    card = <StepChecklist turnId={turnId} calls={payload.calls} results={results} />;
  } else if (onlyCall !== undefined && consequence !== undefined) {
    card = (
      <ConsequenceConfirmation
        turnId={turnId}
        call={onlyCall}
        consequence={consequence}
        pending={pending}
        error={errorText}
        onConfirm={() => handleApprove("approved")}
        onLater={() => handleReject("resume")}
        onOpenForm={() => {
          // The form publishes the same thing, so the card must not offer it a second time.
          setContinuedInForm(true);
          void handleReject("none");
        }}
      />
    );
  } else {
    const PlanCard = docked ? DockedPlanApproval : PlanApproval;
    card = (
      <PlanCard
        turnId={turnId}
        calls={payload.calls}
        declinedIds={declinedIds}
        onToggleStep={toggleStep}
        pending={pending}
        canAlwaysApprove={canAlwaysApprove}
        block={approvalBlockOf(payload.calls)}
        error={errorText}
        onApprove={() => handleApprove("approved")}
        onAlways={() => handleApprove("always")}
        onChange={(prompt) => handleReject({ prompt })}
        onCancel={() => handleReject("none")}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {summary !== undefined ? <MarkdownText text={summary} variant="beside-controls" /> : null}
      {card}
    </div>
  );
}

function ConsequenceEditLink({
  turnId,
  edit,
}: {
  readonly turnId: string;
  readonly edit: AgentConsequence["edit"];
}) {
  const t = useTranslation();
  const nav = useNav();
  const { Link } = usePrimitives();
  if (edit === undefined) return null;
  const href = nav.hrefFor(
    { screenId: edit.screenId },
    edit.params === undefined ? undefined : { searchParams: edit.params },
  );
  return (
    <Link href={href} testId={`ai-agent-consequence-edit-${turnId}`}>
      {translateOrFallback(t, edit.label, edit.label)}
    </Link>
  );
}

const BOARD_EDIT_LINK_CLASS =
  "[&_a]:inline-flex [&_a]:h-9 [&_a]:items-center [&_a]:rounded-[7px] [&_a]:border [&_a]:border-border-strong [&_a]:bg-background [&_a]:px-3.5 [&_a]:font-medium [&_a]:text-foreground [&_a]:no-underline";

function ConsequenceConfirmation({
  turnId,
  call,
  consequence,
  pending,
  error,
  onConfirm,
  onLater,
  onOpenForm,
}: {
  readonly turnId: string;
  readonly call: ProposedToolCall;
  readonly consequence: AgentConsequence;
  readonly pending: boolean;
  readonly error: string | undefined;
  readonly onConfirm: () => void;
  readonly onLater: () => void;
  readonly onOpenForm: () => void;
}) {
  const t = useTranslation();
  const { Button, Card } = usePrimitives();
  const features = useAppFeatures();
  const docked = useIsDockedPresentation();
  const subject = stepSubject(call);
  const title = callTitle(features, call, t);
  const block = approvalBlockOf([call]);
  const positions = stepPositions([call]);
  return (
    <Card
      options={{ padded: false, radius: "lg" }}
      slots={{
        header: (
          <div className={docked ? "border-b px-3 py-[11px]" : "border-b bg-muted px-3 py-2.5"}>
            <h3 className="text-sm font-semibold">
              {subject === undefined ? title : `${title}: ${subject}`}
            </h3>
          </div>
        ),
        footer: (
          <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-2">
            {block !== undefined ? (
              <ApprovalBlockNotice turnId={turnId} block={block} />
            ) : (
              <Button
                type="button"
                className={docked ? BOARD_PRIMARY_BUTTON_CLASS : "whitespace-nowrap"}
                onClick={onConfirm}
                disabled={pending}
                testId={`ai-agent-consequence-confirm-${turnId}`}
              >
                {consequence.confirmLabel === undefined
                  ? t("ai-agent:ui.consequenceConfirm")
                  : translateOrFallback(t, consequence.confirmLabel, consequence.confirmLabel)}
              </Button>
            )}
            {docked ? (
              <span className={BOARD_EDIT_LINK_CLASS}>
                <ConsequenceEditLink turnId={turnId} edit={consequence.edit} />
              </span>
            ) : null}
            <Button
              type="button"
              variant={docked ? "link" : "secondary"}
              className={docked ? "ml-auto whitespace-nowrap" : "whitespace-nowrap"}
              onClick={onLater}
              disabled={pending}
              testId={`ai-agent-consequence-later-${turnId}`}
            >
              {t(docked ? "ai-agent:ui.planNo" : "ai-agent:ui.consequenceLater")}
            </Button>
          </div>
        ),
      }}
      testId={`ai-agent-consequence-${turnId}`}
    >
      <div className="flex flex-col gap-2 px-3 py-2.5 text-sm">
        <p data-testid={`ai-agent-consequence-text-${turnId}`}>
          {translateOrFallback(t, consequence.text, consequence.text)}
        </p>
        <PreviewRows
          testIdBase="ai-agent-consequence-preview"
          turnId={turnId}
          preview={call.preview}
        />
        <StepThumbnails call={call} positions={positions} />
        <CostLine call={call} />
        {docked && call.preview !== undefined ? null : (
          <StepDetails
            call={call}
            positions={positions}
            forceOpen
            hideToggle
            onOpenForm={onOpenForm}
          />
        )}
        {docked ? null : <ConsequenceEditLink turnId={turnId} edit={consequence.edit} />}
        {error !== undefined ? (
          <div className="text-status-bad" data-testid={`ai-agent-proposal-error-${turnId}`}>
            {error}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function DeclinedLine({
  turnId,
  postponed,
}: {
  readonly turnId: string;
  readonly postponed: boolean;
}) {
  const t = useTranslation();
  return (
    <div
      data-testid={`ai-agent-proposal-declined-${turnId}`}
      className="text-sm text-muted-foreground"
    >
      {t(postponed ? "ai-agent:ui.consequencePostponed" : "ai-agent:ui.planCancelled")}
    </div>
  );
}

/** One line per step: a spinner while the approve runs, then its outcome and the record it wrote. */
function StepChecklist({
  turnId,
  calls,
  results,
}: {
  readonly turnId: string;
  readonly calls: readonly ProposedToolCall[];
  /** Undefined while the approve is still running. */
  readonly results: DecidedProposal | undefined;
}) {
  const t = useTranslation();
  const outcomes = calls.map((call) => results?.outcomes[call.toolCallId] ?? null);
  const heading =
    results === undefined
      ? t("ai-agent:ui.checklistRunning")
      : outcomes.every((outcome) => outcome !== null && isApprovedOutcome(outcome))
        ? t("ai-agent:ui.checklistDone")
        : t("ai-agent:ui.checklistIncomplete");
  return (
    <div data-testid={`ai-agent-checklist-${turnId}`} className="flex flex-col gap-2 text-sm">
      <span className="font-semibold">{heading}</span>
      <ul className="flex flex-col gap-2">
        {calls.map((call, index) => (
          <ChecklistStep
            key={call.toolCallId}
            call={call}
            outcome={outcomes[index] ?? null}
            recordId={results?.recordIds[call.toolCallId]}
            recordLabel={results?.recordLabels[call.toolCallId]}
            records={results?.records[call.toolCallId]}
          />
        ))}
      </ul>
    </div>
  );
}

function ChecklistStep({
  call,
  outcome,
  recordId,
  recordLabel,
  records,
}: {
  readonly call: ProposedToolCall;
  readonly outcome: ProposalOutcome | null;
  readonly recordId: string | undefined;
  readonly recordLabel: string | undefined;
  readonly records: readonly WrittenRecordKey[] | undefined;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const features = useAppFeatures();
  const { navigate } = useAgentClientTools();
  const approved = outcome !== null && isApprovedOutcome(outcome);
  // An update names its record in the input; a create's id only comes back from the approve.
  const inputRecordId =
    isRecordWithId(call.input) && !isCallResultReference(call.input.id) ? call.input.id : undefined;
  const openTargets =
    approved && !isDeleteHandlerQn(call.handlerQn)
      ? openTargetsOf(call.handlerQn, recordId ?? inputRecordId, records)
      : [];
  const resultLine = approved
    ? (recordLabel ?? stepSubject(call))
    : outcome === null
      ? stepSubject(call)
      : t(`ai-agent:ui.proposalStatus.${outcome}`);
  return (
    <li
      data-testid={`ai-agent-checklist-step-${call.toolCallId}`}
      data-outcome={outcome ?? "running"}
      className="flex items-start gap-3"
    >
      <StepMarker tone={approved ? "ok" : outcome === "failed" ? "bad" : "neutral"}>
        {outcome === null ? (
          <Icon name="loader" className="size-3 animate-spin" />
        ) : (
          <Icon
            name={approved ? "check" : outcome === "failed" ? "x" : "more-horizontal"}
            className="size-3"
          />
        )}
        <span className="sr-only">
          {outcome === null
            ? t("ai-agent:ui.checklistRunning")
            : t(`ai-agent:ui.proposalStatus.${outcome}`)}
        </span>
      </StepMarker>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{callTitle(features, call, t)}</span>
        {resultLine !== undefined ? (
          <span
            className="text-muted-foreground"
            data-testid={`ai-agent-checklist-result-${call.toolCallId}`}
          >
            {resultLine}
          </span>
        ) : null}
        {openTargets.length > 0 ? (
          <div className="flex flex-wrap gap-x-3">
            {openTargets.map((target) => {
              const sameEntity = openTargets.filter((other) => other.entity === target.entity);
              const isRepeatedEntity = sameEntity.length > 1;
              const label = openRecordLabel(features, target.entity, openTargets.length, t);
              return (
                <Button
                  key={`${target.entity}/${target.id}`}
                  type="button"
                  variant="link"
                  onClick={() => navigate(target.entity, target.id)}
                  testId={
                    openTargets.length === 1
                      ? `ai-agent-proposal-open-${call.toolCallId}`
                      : isRepeatedEntity
                        ? `ai-agent-proposal-open-${call.toolCallId}-${target.entity}-${target.id}`
                        : `ai-agent-proposal-open-${call.toolCallId}-${target.entity}`
                  }
                >
                  {isRepeatedEntity ? `${sameEntity.indexOf(target) + 1}. ${label}` : label}
                </Button>
              );
            })}
          </div>
        ) : null}
      </div>
    </li>
  );
}
