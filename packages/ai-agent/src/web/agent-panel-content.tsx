import { usePrimitives } from "@cosmicdrift/kumiko-renderer";
import { EmptyState, ErrorState } from "@cosmicdrift/kumiko-renderer/web";
import { AGENT_CAP_EXCEEDED_I18N_KEY, isProviderErrorCode } from "../constants.ts";
import {
  errorTurnOfFailure,
  hasTranscriptContent,
  isAwaitingFirstToken,
  isTranscriptEmpty,
} from "../lib/agent-panel-derivations.ts";
import { agentErrorText } from "../lib/reset-date-param.ts";
import type { AgentPanelView } from "./agent-panel-body.tsx";
import { useIsDockedPresentation } from "./agent-presentation.tsx";
import { useAgentFocus } from "./agent-provider.tsx";
import { AgentSettings } from "./agent-settings.tsx";
import { SuggestionList, TurnRoleGroup } from "./agent-turn-groups.tsx";
import { CameraCapture } from "./camera-capture.tsx";
import { ConversationListView } from "./conversation-list.tsx";
import { ProviderErrorBanner } from "./provider-error-banner.tsx";
import { ASSISTANT_BUBBLE_CLASS, DraftBubble, PendingBubble } from "./turn-cards.tsx";
import type { AgentPanelModel } from "./use-agent-panel-body-model.ts";

function SettingsView({
  model,
  onBackToChat,
}: {
  readonly model: AgentPanelModel;
  readonly onBackToChat: () => void;
}) {
  const { Button } = usePrimitives();
  const { t, dictation } = model;
  return (
    <div className="flex flex-col gap-3 py-3" data-testid="ai-agent-settings-view">
      <div className="flex items-center justify-between">
        <span className="font-semibold">{t("ai-agent:ui.settingsSection")}</span>
        <Button type="button" variant="link" onClick={onBackToChat} testId="ai-agent-settings-back">
          {t("ai-agent:ui.settingsBack")}
        </Button>
      </div>
      <AgentSettings voiceSettings={dictation.voiceSettings} />
    </div>
  );
}

function ErrorNotice({ model }: { readonly model: AgentPanelModel }) {
  const { Banner } = usePrimitives();
  const { t, locale, agent, sending } = model;
  const { error } = agent;
  if (error === null) {
    return null;
  }
  if (error.i18nKey === AGENT_CAP_EXCEEDED_I18N_KEY) {
    return (
      <Banner variant="warning" testId="ai-agent-cap-notice">
        {agentErrorText(t, locale, error)}
      </Banner>
    );
  }
  if (isProviderErrorCode(error.code)) {
    const causeTurn = errorTurnOfFailure(error, sending.turnPersistedSinceSend, agent.turns.at(-1));
    return (
      <ProviderErrorBanner
        key={sending.failureKey}
        error={error}
        causeShownInTurn={causeTurn !== undefined}
        retryAfterSeconds={causeTurn?.retryAfterSeconds}
        onRetry={sending.handleRetry}
      />
    );
  }
  return <ErrorState error={error} onRetry={sending.handleRetry} testId="ai-agent-error-state" />;
}

/** Shown below the question, never stored and never sent to the model. */
function NoAnswerNotice({ text }: { readonly text: string }) {
  const docked = useIsDockedPresentation();
  return (
    <div
      role="status"
      className={
        docked ? `${ASSISTANT_BUBBLE_CLASS} text-[13px] text-foreground/80` : ASSISTANT_BUBBLE_CLASS
      }
    >
      {text}
    </div>
  );
}

function TranscriptBody({ model }: { readonly model: AgentPanelModel }) {
  const { t, agent, sending, suggestions, turnGroups, answerMissing, handsFreeMode, compact } =
    model;
  const hasFocusSuggestions = (useAgentFocus()?.suggestions?.length ?? 0) > 0;
  const docked = useIsDockedPresentation();
  const awaitingFirstToken = isAwaitingFirstToken(agent.status, agent.streamDraft);
  const suggestionList = (
    <SuggestionList
      suggestions={suggestions}
      t={t}
      onPick={sending.handlePick}
      disabled={agent.status === "streaming"}
    />
  );
  if (isTranscriptEmpty(agent)) {
    // The screen brought its own suggestions: they stand as plain pills, no empty-state box around them.
    if (hasFocusSuggestions && !docked) {
      return <div data-testid="ai-agent-empty-state">{suggestionList}</div>;
    }
    return (
      <EmptyState
        title={t("ai-agent:ui.emptyTitle")}
        description={t("ai-agent:ui.emptyDescription")}
        action={docked ? undefined : suggestionList}
        testId="ai-agent-empty-state"
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {turnGroups.map((group) => (
        <TurnRoleGroup
          key={group.turns[0]?.id ?? group.role}
          group={group}
          t={t}
          speech={handsFreeMode.speech}
          showSentContext={!compact && !docked}
          compact={compact}
        />
      ))}
      {answerMissing ? <NoAnswerNotice text={t("ai-agent:ui.noAnswer")} /> : null}
      {hasFocusSuggestions && !docked ? suggestionList : null}
      {agent.streamDraft.length > 0 ? <DraftBubble text={agent.streamDraft} /> : null}
      {awaitingFirstToken ? <PendingBubble text={t("ai-agent:ui.pending")} /> : null}
    </div>
  );
}

function ChatTranscript({ model }: { readonly model: AgentPanelModel }) {
  const { agent, bottomRef, compact } = model;
  const { loadError } = agent;
  const docked = useIsDockedPresentation();
  return (
    <div
      className={
        hasTranscriptContent(agent.turns, agent.streamDraft, agent.status) && !compact && !docked
          ? "flex min-h-full flex-1 flex-col justify-end gap-4 py-3"
          : "flex min-h-full flex-1 flex-col gap-4 py-3"
      }
    >
      <TranscriptBody model={model} />
      <ErrorNotice model={model} />
      {loadError !== null ? (
        <ErrorState
          error={loadError}
          onRetry={agent.retryLoad}
          testId="ai-agent-load-error-state"
        />
      ) : null}
      <div ref={bottomRef} />
    </div>
  );
}

export function AgentPanelContent({
  view,
  onBackToChat,
  model,
}: {
  readonly view: AgentPanelView;
  readonly onBackToChat: () => void;
  readonly model: AgentPanelModel;
}) {
  const { panels, uploads } = model;
  if (view === "settings") {
    return <SettingsView model={model} onBackToChat={onBackToChat} />;
  }
  if (view === "conversations" || view === "confirm-new") {
    return (
      <ConversationListView
        key={view}
        confirmNewOnOpen={view === "confirm-new"}
        onDone={onBackToChat}
        attachmentsAtRisk={uploads.attachments.some((attachment) => attachment.status !== "error")}
      />
    );
  }
  if (panels.showCamera) {
    return (
      <CameraCapture
        onUse={(file) => void uploads.uploadReporting(file)}
        onClose={() => panels.setShowCamera(false)}
      />
    );
  }
  return <ChatTranscript model={model} />;
}
