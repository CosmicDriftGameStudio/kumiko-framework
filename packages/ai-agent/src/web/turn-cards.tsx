import {
  useAppFeatures,
  useDisclosure,
  useLocale,
  useMutation,
  usePrimitives,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import { Icon, StatusBadge } from "@cosmicdrift/kumiko-renderer/web";
import { useState } from "react";
import { REOPEN_QN } from "../constants.ts";
import type { ReopenResult } from "../feature.ts";
import { stripDisplayControlChars } from "../label.ts";
import { formatToolPayload } from "../lib/format-payload.ts";
import { callTitle, resolvedHandlerLabel, stepRowText } from "../lib/handler-label.ts";
import { isAlreadyOpenResult, openedScreenOf } from "../lib/navigate-target.ts";
import { isReopened } from "../lib/proposal-outcome.ts";
import { agentErrorText } from "../lib/reset-date-param.ts";
import { entityFromHandlerQn } from "../lib/screen-for-proposal.ts";
import { toolErrorText } from "../lib/tool-error-text.ts";
import { translateOrFallback } from "../lib/translate.ts";
import { changedRecordOf, isRecordWithId } from "../record.ts";
import {
  AGENT_REASONS,
  type AgentTurn,
  type ErrorTurnPayload,
  type FailedStep,
  type OpenStep,
  type TextTurnPayload,
  type ToolTurnPayload,
} from "../types.ts";
import { useAgentState } from "./agent-provider.tsx";
import { ClarifyTurn } from "./clarify-turn.tsx";
import { useAgentClientTools } from "./client-tools.ts";
import { MarkdownText } from "./markdown-text.tsx";
import { OpenedScreenTurn } from "./opened-screen-turn.tsx";
import { PlanChangedNotice } from "./plan-changed-notice.tsx";
import { ProposalTurn } from "./proposal-turn.tsx";
import {
  isTemplateImportResultTurn,
  TemplateImportResultView,
} from "./template-import-result-card.tsx";

export const ASSISTANT_BUBBLE_CLASS = "max-w-full self-start";

export function TurnView({ turn }: { readonly turn: AgentTurn }) {
  const payload = turn.payload;
  switch (payload.kind) {
    case "text":
      return <TextTurn payload={payload} />;
    case "tool":
      return payload.leadText === undefined ? (
        <ToolTurn payload={payload} />
      ) : (
        <div className="flex flex-col gap-2">
          <div
            className={ASSISTANT_BUBBLE_CLASS}
            data-testid={`ai-agent-tool-lead-${payload.toolCallId}`}
          >
            <MarkdownText text={payload.leadText} />
          </div>
          <ToolTurn payload={payload} />
        </div>
      );
    case "error":
      return <ErrorTurn payload={payload} />;
    case "clarify":
      return payload.leadText === undefined ? (
        <ClarifyTurn turnId={turn.id} payload={payload} />
      ) : (
        <div className="flex flex-col gap-2">
          <div className={ASSISTANT_BUBBLE_CLASS} data-testid={`ai-agent-clarify-lead-${turn.id}`}>
            <MarkdownText text={payload.leadText} />
          </div>
          <ClarifyTurn turnId={turn.id} payload={payload} />
        </div>
      );
    case "proposal":
      return (
        <ProposalTurn turnId={turn.id} conversationId={turn.conversationId} payload={payload} />
      );
  }
}

export function DraftBubble({ text }: { readonly text: string }) {
  return (
    <div className={ASSISTANT_BUBBLE_CLASS} data-testid="ai-agent-draft">
      <MarkdownText text={text} />
    </div>
  );
}

export function PendingBubble({ text }: { readonly text: string }) {
  return (
    <div className={ASSISTANT_BUBBLE_CLASS} data-testid="ai-agent-pending" role="status">
      {text}
    </div>
  );
}

function TextTurn({ payload }: { readonly payload: TextTurnPayload }) {
  const t = useTranslation();
  const text =
    payload.reason === undefined
      ? payload.text
      : translateOrFallback(t, payload.reason, payload.text);
  return (
    <div className="flex flex-col gap-2">
      {payload.attachments !== undefined && payload.attachments.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" data-testid="ai-agent-turn-attachments">
          {payload.attachments.map((attachment) => (
            <StatusBadge
              key={attachment.id}
              tone="muted"
              testId={`ai-agent-attachment-chip-${attachment.id}`}
            >
              {attachment.fileName}
            </StatusBadge>
          ))}
        </div>
      ) : null}
      <MarkdownText text={text} />
      {payload.failedSteps !== undefined && payload.failedSteps.length > 0 ? (
        <FailedStepsBlock steps={payload.failedSteps} />
      ) : null}
      {payload.openSteps !== undefined && payload.openSteps.length > 0 ? (
        <OpenStepsBlock steps={payload.openSteps} />
      ) : null}
    </div>
  );
}

function FailedStepsBlock({ steps }: { readonly steps: readonly FailedStep[] }) {
  const t = useTranslation();
  const features = useAppFeatures();
  return (
    <div
      data-testid="ai-agent-failed-steps"
      className="flex flex-col gap-1 text-sm text-status-bad"
    >
      <span className="font-semibold">{t("ai-agent:ui.failedStepsHeading")}</span>
      <ul className="list-disc pl-5">
        {steps.map((step) => (
          <li key={step.toolCallId} data-testid={`ai-agent-failed-step-${step.toolCallId}`}>
            {callTitle(features, step, t)}: {toolErrorText(t, step)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function OpenStepsBlock({ steps }: { readonly steps: readonly OpenStep[] }) {
  const t = useTranslation();
  const features = useAppFeatures();
  return (
    <div data-testid="ai-agent-open-steps" className="flex flex-col gap-1 text-sm">
      <span className="font-semibold">{t("ai-agent:ui.openStepsHeading")}</span>
      <ul className="flex flex-col gap-1.5">
        {steps.map((step) => (
          <li
            key={step.toolCallId}
            data-testid={`ai-agent-open-step-${step.toolCallId}`}
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
          >
            <span>{stepRowText(callTitle(features, step, t), step.label)}</span>
            {step.heldBack === true ? null : <ReopenStepAction step={step} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Offers the postponed call again as its own confirmation card; the user never has to type it out.
function ReopenStepAction({ step }: { readonly step: OpenStep }) {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Button } = usePrimitives();
  const { conversationId, turns, status, appendTurn } = useAgentState();
  const reopen = useMutation<ReopenResult>(REOPEN_QN);
  const [error, setError] = useState<DispatcherError | null>(null);
  if (isReopened(step.proposalTurnId, turns)) return null;

  const handleReopen = async () => {
    setError(null);
    const result = await reopen.mutate({
      conversationId,
      proposalTurnId: step.proposalTurnId,
      locale,
    });
    if (result.isSuccess) appendTurn(result.data.turn);
    else setError(result.error);
  };
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className="whitespace-nowrap"
        onClick={handleReopen}
        disabled={reopen.pending || status === "streaming"}
        testId={`ai-agent-reopen-step-${step.toolCallId}`}
      >
        {step.confirmLabel === undefined
          ? t("ai-agent:ui.consequenceConfirm")
          : translateOrFallback(t, step.confirmLabel, step.confirmLabel)}
      </Button>
      {error === null ? null : (
        <span className="text-status-bad" role="alert">
          {agentErrorText(t, locale, error)}
        </span>
      )}
    </>
  );
}

function ToolTurn({ payload }: { readonly payload: ToolTurnPayload }) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const { navigate } = useAgentClientTools();
  const details = useDisclosure();
  const features = useAppFeatures();
  const label =
    (payload.handlerQn === undefined
      ? undefined
      : resolvedHandlerLabel(features, payload.handlerQn, t)) ??
    translateOrFallback(t, `ai-agent:tool.${payload.toolName}`, t("ai-agent:ui.toolGeneric"));

  const entity =
    payload.ok && payload.handlerQn ? entityFromHandlerQn(payload.handlerQn) : undefined;
  const recordId = payload.ok && isRecordWithId(payload.data) ? payload.data.id : undefined;
  const canOpen = entity !== undefined && recordId !== undefined;
  // Tool errors echo model-authored input back — same spoofing class as a
  // hostile record label (bidi override, fake newline+checkmark), see label.ts.
  const failureText =
    payload.error === undefined
      ? undefined
      : toolErrorText(t, { ...payload, error: payload.error });
  // The failed badge and the error turn already say "could not be executed".
  const toolError = failureText === t(AGENT_REASONS.toolFailed) ? undefined : failureText;

  if (payload.handlerQn === undefined && isAlreadyOpenResult(payload.data)) return null;
  const openedScreen = openedScreenOf(payload);
  if (openedScreen !== undefined) {
    return <OpenedScreenTurn target={openedScreen} />;
  }

  if (isTemplateImportResultTurn(payload)) {
    return <TemplateImportResultView payload={payload} />;
  }

  if (payload.ok && payload.effect === "proposal") {
    return (
      <PlanChangedNotice
        payload={payload}
        handlerLabel={label}
        fallbackTarget={
          changedRecordOf(payload.data) ?? (canOpen ? { entity, id: recordId } : undefined)
        }
      />
    );
  }

  return (
    <div
      data-testid={`ai-agent-tool-${payload.toolCallId}`}
      className="flex flex-col gap-1.5 text-sm"
    >
      <div className="flex items-center gap-2">
        <span
          className={`flex size-5 shrink-0 items-center justify-center rounded-full ${
            payload.ok
              ? "bg-status-ok-surface text-status-ok"
              : "bg-status-bad-surface text-status-bad"
          }`}
        >
          <Icon name={payload.ok ? "check" : "x"} className="size-3" />
          <span className="sr-only">
            {t(payload.ok ? "ai-agent:ui.toolOk" : "ai-agent:ui.toolFailed")}
          </span>
        </span>
        <span className="flex-1">{label}</span>
        {canOpen ? (
          <Button
            type="button"
            variant="link"
            onClick={() => navigate(entity, recordId)}
            testId={`ai-agent-tool-open-${payload.toolCallId}`}
          >
            {t("ai-agent:ui.openRecord")}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="link"
          expanded={details.open}
          iconEnd={details.open ? "chevron-up" : "chevron-down"}
          onClick={details.onToggle}
          testId={`ai-agent-tool-details-${payload.toolCallId}`}
        >
          {t("ai-agent:ui.toolDetails")}
        </Button>
      </div>
      {details.open ? (
        <pre className="overflow-x-auto whitespace-pre-wrap text-xs">
          {formatToolPayload(payload.input)}
        </pre>
      ) : null}
      {!payload.ok && toolError ? <div className="text-status-bad">{toolError}</div> : null}
    </div>
  );
}

function ErrorTurn({ payload }: { readonly payload: ErrorTurnPayload }) {
  const t = useTranslation();
  // AGENT_REASONS values already carry the "agent." prefix (see constants.ts),
  // so the reason itself is the i18n key AI_AGENT_I18N is keyed by.
  // The message fallback only shows when this client's bundle predates the
  // server's reason key — that path renders model-touched text, so strip it.
  const text = translateOrFallback(t, payload.reason, stripDisplayControlChars(payload.message));
  return <div data-testid="ai-agent-error">{text}</div>;
}
