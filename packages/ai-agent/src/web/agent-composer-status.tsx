import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { ProgressBar, StatusBadge } from "@cosmicdrift/kumiko-renderer/web";
import { TRANSCRIPTION_QUOTA_EXHAUSTED_REASON } from "../constants.ts";
import type { AttachmentUploadState } from "../lib/attachment-state.ts";
import {
  failedAttachmentReads,
  isAttachmentReadingTimedOut,
  readingAttachmentReads,
} from "../lib/attachment-state.ts";
import type { AgentPanelModel } from "./use-agent-panel-body-model.ts";
import type { PanelDictation } from "./use-agent-panel-dictation.ts";
import { meterPosition } from "./use-audio-level.ts";

type ModelProps = { readonly model: AgentPanelModel };

function DismissAction({ model, localId }: ModelProps & { readonly localId: string }) {
  const { Button } = usePrimitives();
  return (
    <Button
      type="button"
      variant="link"
      onClick={() => model.uploads.dismiss(localId)}
      testId="ai-agent-attach-dismiss"
    >
      {model.t("ai-agent:ui.attachDismiss")}
    </Button>
  );
}

function ReadingStatus({ model, state }: ModelProps & { readonly state: AttachmentUploadState }) {
  const timedOut = isAttachmentReadingTimedOut(state, model.now);
  return (
    <span className="flex items-center gap-1">
      <StatusBadge tone={timedOut ? "warn" : "muted"} testId="ai-agent-attach-reading">
        {timedOut
          ? model.t("ai-agent:ui.attachReadingTimeout")
          : model.t("ai-agent:ui.attachReading")}
      </StatusBadge>
      {timedOut ? <DismissAction model={model} localId={state.localId} /> : null}
    </span>
  );
}

function UploadFailedStatus({
  model,
  state,
}: ModelProps & { readonly state: AttachmentUploadState }) {
  return (
    <span className="flex items-center gap-1">
      <StatusBadge tone="bad" testId="ai-agent-attach-upload-failed">
        {state.fileName}: {state.error}
      </StatusBadge>
      <DismissAction model={model} localId={state.localId} />
    </span>
  );
}

function ReadFailedStatus({
  model,
  state,
}: ModelProps & { readonly state: AttachmentUploadState }) {
  return (
    <span className="flex items-center gap-1">
      {/* `readState.error` is a fixed server-side tag (see
      INGEST_FAILURE_REASON), never the provider's raw failure
      message — always shown via the localized copy, never the
      tag itself. */}
      <StatusBadge tone="bad" testId="ai-agent-attach-read-failed">
        {state.fileName}: {model.t("agent.attachment_ingest_failed")}
      </StatusBadge>
      <DismissAction model={model} localId={state.localId} />
    </span>
  );
}

function AttachmentBadges({ model }: ModelProps) {
  const { uploads } = model;
  const { attachments } = uploads;
  return (
    <>
      {uploads.readyCount > 0 ? (
        <StatusBadge tone="muted" testId="ai-agent-attach-count">
          {uploads.readyCount}
        </StatusBadge>
      ) : null}
      {readingAttachmentReads(attachments).map((state) => (
        <ReadingStatus key={state.localId} model={model} state={state} />
      ))}
      {attachments
        .filter((state) => state.status === "error")
        .map((state) => (
          <UploadFailedStatus key={state.localId} model={model} state={state} />
        ))}
      {failedAttachmentReads(attachments).map((state) => (
        <ReadFailedStatus key={state.localId} model={model} state={state} />
      ))}
    </>
  );
}

function VoiceLiveBadges({ model }: ModelProps) {
  const { t, dictation } = model;
  const { live, voice } = dictation;
  return (
    <>
      {dictation.voiceAvailable && (dictation.dictation.recording || voice.recording) ? (
        <div className="w-40">
          <ProgressBar value={meterPosition(dictation.audioLevel)} testId="ai-agent-voice-level" />
        </div>
      ) : null}
      {live.partialText.length > 0 ? (
        <StatusBadge tone="muted" testId="ai-agent-voice-live">
          {live.partialText}
        </StatusBadge>
      ) : null}
      {live.endedBy !== null ? (
        <StatusBadge tone="muted" testId="ai-agent-voice-ended">
          {t(`ai-agent:ui.voiceEnded.${live.endedBy}`)}
        </StatusBadge>
      ) : null}
    </>
  );
}

export function AutoSendHint({ dictation }: { readonly dictation: PanelDictation }) {
  const { Button } = usePrimitives();
  const t = useTranslation();
  if (!dictation.autoSendPending) {
    return null;
  }
  return (
    <span className="flex items-center gap-1">
      <StatusBadge tone="muted" testId="ai-agent-autosend-hint">
        {t("ai-agent:ui.autoSendHint")}
      </StatusBadge>
      <Button
        type="button"
        variant="link"
        onClick={dictation.cancelAutoSend}
        testId="ai-agent-autosend-cancel"
      >
        {t("ai-agent:ui.autoSendCancel")}
      </Button>
    </span>
  );
}

function HandsFreeStateStatus({ model }: ModelProps) {
  const { handsFree, handsFreeAvailable } = model.handsFreeMode;
  if (!handsFreeAvailable || handsFree.state === "idle") {
    return null;
  }
  return (
    <StatusBadge
      tone={handsFree.state === "failed" ? "bad" : "muted"}
      testId="ai-agent-hands-free-state"
    >
      {model.t(`ai-agent:ui.handsFree.${handsFree.state}`)}
    </StatusBadge>
  );
}

export function VoiceProblemBadges({
  dictation,
  speechFailed = false,
}: {
  readonly dictation: PanelDictation;
  readonly speechFailed?: boolean;
}) {
  const t = useTranslation();
  const { voice, live } = dictation;
  return (
    <>
      {voice.quotaExhausted || live.quotaExhausted ? (
        <StatusBadge tone="bad" testId="ai-agent-voice-quota">
          {t(TRANSCRIPTION_QUOTA_EXHAUSTED_REASON)}
        </StatusBadge>
      ) : null}
      {voice.failed || (live.failed && !dictation.liveErrorAcknowledged) ? (
        <StatusBadge tone="bad" testId="ai-agent-voice-error">
          {t("ai-agent:ui.voiceFailed")}
        </StatusBadge>
      ) : null}
      {speechFailed ? (
        <StatusBadge tone="bad" testId="ai-agent-speak-error">
          {t("ai-agent:ui.speakFailed")}
        </StatusBadge>
      ) : null}
    </>
  );
}

export function ComposerStatus({ model }: ModelProps) {
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="ai-agent-composer-status">
      <AttachmentBadges model={model} />
      <VoiceLiveBadges model={model} />
      <AutoSendHint dictation={model.dictation} />
      <HandsFreeStateStatus model={model} />
      <VoiceProblemBadges
        dictation={model.dictation}
        speechFailed={model.handsFreeMode.speech?.failed ?? false}
      />
    </div>
  );
}
