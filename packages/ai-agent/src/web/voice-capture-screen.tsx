import { useLocale, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Icon } from "@cosmicdrift/kumiko-renderer/web";
import { type KeyboardEvent, useCallback, useRef, useState } from "react";
import { TRANSCRIPTION_QUOTA_EXHAUSTED_REASON } from "../constants.ts";
import { levelRingScaleClass } from "../lib/voice-level-ring.ts";
import { meterPosition, useAudioLevel } from "./use-audio-level.ts";
import { formatElapsed, useElapsedSeconds } from "./use-elapsed-seconds.ts";
import { useEscapeKey } from "./use-escape-key.ts";
import { useLiveTranscription } from "./use-live-transcription.ts";
import { usePushToTalk } from "./use-push-to-talk.ts";
import { useTranscribePolicy } from "./use-transcribe-policy.ts";
import { useVoiceRecorder, type VoiceRecorderState } from "./use-voice-recorder.ts";

export type VoiceCaptureScreenProps = {
  readonly open: boolean;
  readonly title: string;
  readonly hint: string;
  readonly onCancel: () => void;
  /** `interrupted`: the connection or the quota broke the dictation off. Let the user check such a text before it is saved or sent. */
  readonly onTranscript: (text: string, options?: { readonly interrupted: boolean }) => void;
};

function VoiceCaptureMicRing({
  ringScaleClass,
  dictation,
  usable,
  consumeHoldClick,
  start,
  setMicButton,
}: {
  readonly ringScaleClass: string;
  readonly dictation: VoiceRecorderState;
  readonly usable: boolean;
  readonly consumeHoldClick: () => boolean;
  readonly start: () => void;
  readonly setMicButton: (button: HTMLButtonElement | null) => void;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  return (
    <div className="relative flex size-28 items-center justify-center">
      <div
        aria-hidden="true"
        data-testid="ai-agent-voice-capture-ring"
        className={`absolute inset-0 rounded-full bg-primary/10 transition-transform duration-100 ${ringScaleClass}`}
      />
      <div aria-hidden="true" className="absolute size-20 rounded-full bg-primary/20" />
      <Button
        ref={setMicButton}
        type="button"
        variant="primary"
        ariaLabel={t("ai-agent:ui.voiceToggle")}
        title={t("ai-agent:ui.voiceToggle")}
        pressed={dictation.recording}
        disabled={!usable || dictation.pending}
        onClick={() => {
          if (!consumeHoldClick()) {
            if (dictation.recording) dictation.stop();
            else start();
          }
        }}
        className="relative size-16 touch-none select-none rounded-full border-transparent bg-primary text-primary-foreground ring-0 hover:bg-primary [&_svg]:size-7"
        testId="ai-agent-voice-capture-mic"
      >
        <Icon name="mic" />
      </Button>
    </div>
  );
}

function VoiceCaptureReadout({
  dictation,
  elapsed,
  liveText,
  errorText,
  hint,
}: {
  readonly dictation: VoiceRecorderState;
  readonly elapsed: number;
  readonly liveText: string;
  readonly errorText: string | null;
  readonly hint: string;
}) {
  const t = useTranslation();
  return (
    <>
      <p className="font-mono text-sm tabular-nums" data-testid="ai-agent-voice-capture-time">
        {dictation.recording ? "● " : ""}
        {formatElapsed(elapsed)}
      </p>
      {liveText.length > 0 ? (
        <p className="max-w-md text-xl leading-relaxed" data-testid="ai-agent-voice-capture-live">
          {liveText}
        </p>
      ) : null}
      {dictation.pending ? (
        <p className="text-sm text-muted-foreground" data-testid="ai-agent-voice-capture-pending">
          {t("ai-agent:ui.voiceTranscribing")}
        </p>
      ) : null}
      {errorText !== null ? (
        <p
          role="alert"
          className="max-w-md text-sm text-destructive"
          data-testid="ai-agent-voice-capture-error"
        >
          {errorText}
        </p>
      ) : null}
      <p className="max-w-xs text-xs text-muted-foreground">{hint}</p>
    </>
  );
}

// Not `instanceof HTMLElement`: a Document-PiP window has its own realm.
function isFocusable(element: Element | null): element is HTMLElement {
  return element !== null && "focus" in element;
}

// Takes the focus itself, not a button, so Space talks right away; the opener gets it back on close.
function useDialogFocus(): {
  readonly setDialog: (node: HTMLDivElement | null) => void;
  readonly trapTab: (event: KeyboardEvent<HTMLDivElement>) => void;
} {
  const openerRef = useRef<HTMLElement | null>(null);
  const setDialog = useCallback((node: HTMLDivElement | null) => {
    if (node === null) {
      openerRef.current?.focus();
      // skip: closing only hands the focus back
      return;
    }
    const active = node.ownerDocument.activeElement;
    openerRef.current = isFocusable(active) ? active : null;
    node.focus();
  }, []);
  const trapTab = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    // skip: only Tab moves the focus
    if (event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const buttons = [...dialog.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    const wrapTo = event.shiftKey ? buttons.at(-1) : buttons[0];
    const active = dialog.ownerDocument.activeElement;
    if (active === edge || active === dialog) {
      event.preventDefault();
      wrapTo?.focus();
    }
  }, []);
  return { setDialog, trapTab };
}

function VoiceCaptureBody({
  title,
  hint,
  onCancel,
  onTranscript,
}: Omit<VoiceCaptureScreenProps, "open">) {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Button } = usePrimitives();
  const policy = useTranscribePolicy();
  const [nothingRecognised, setNothingRecognised] = useState(false);
  const [liveFailureAcknowledged, setLiveFailureAcknowledged] = useState(false);
  const [micButton, setMicButton] = useState<HTMLButtonElement | null>(null);

  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const deliverTranscript = useCallback(
    (...[text, ...options]: Parameters<VoiceCaptureScreenProps["onTranscript"]>) => {
      const transcript = text.trim();
      if (transcript.length === 0) {
        setNothingRecognised(true);
        return;
      }
      onTranscriptRef.current(transcript, ...options);
    },
    [],
  );

  const voice = useVoiceRecorder(deliverTranscript);
  const live = useLiveTranscription(deliverTranscript, locale);
  const dictation: VoiceRecorderState =
    policy.streaming && live.supported && !live.failed ? live : voice;
  const level = useAudioLevel(dictation.stream);
  const elapsed = useElapsedSeconds(dictation.recording);
  const usable = policy.enabled && dictation.supported;

  const start = useCallback(() => {
    setNothingRecognised(false);
    if (live.failed) setLiveFailureAcknowledged(true);
    dictation.start();
  }, [dictation, live.failed]);
  const { consumeHoldClick } = usePushToTalk(
    usable,
    { start, stop: dictation.stop, pending: dictation.pending },
    micButton,
  );

  const cancel = useCallback(() => {
    voice.cancel();
    live.cancel();
    onCancel();
  }, [voice, live, onCancel]);
  useEscapeKey(cancel);
  const { setDialog, trapTab } = useDialogFocus();

  const quotaExhausted = voice.quotaExhausted || live.quotaExhausted;
  const failed = voice.failed || (live.failed && !liveFailureAcknowledged);
  const errorText = quotaExhausted
    ? t(TRANSCRIPTION_QUOTA_EXHAUSTED_REASON)
    : failed
      ? t("ai-agent:ui.voiceFailed")
      : nothingRecognised
        ? t("ai-agent:ui.voiceCaptureEmpty")
        : !policy.loading && !usable
          ? t("ai-agent:ui.voiceCaptureUnavailable")
          : null;
  const liveText = dictation === live ? live.partialText : "";
  const ringScaleClass = levelRingScaleClass(meterPosition(level));

  return (
    <div
      ref={setDialog}
      tabIndex={-1}
      onKeyDown={trapTab}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="ai-agent-voice-capture"
      className="fixed inset-0 z-50 flex flex-col bg-background text-foreground"
    >
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="text-base font-semibold">{title}</h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          icon="x"
          ariaLabel={t("ai-agent:ui.closeAriaLabel")}
          onClick={cancel}
          testId="ai-agent-voice-capture-close"
        />
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
        <VoiceCaptureMicRing
          ringScaleClass={ringScaleClass}
          dictation={dictation}
          usable={usable}
          consumeHoldClick={consumeHoldClick}
          start={start}
          setMicButton={setMicButton}
        />
        <VoiceCaptureReadout
          dictation={dictation}
          elapsed={elapsed}
          liveText={liveText}
          errorText={errorText}
          hint={hint}
        />
        <Button
          type="button"
          variant="secondary"
          onClick={cancel}
          testId="ai-agent-voice-capture-cancel"
        >
          {t("ai-agent:ui.abort")}
        </Button>
      </div>
    </div>
  );
}

/** Full-screen hold-to-talk capture. Delivers one transcript to `onTranscript`; closing is up to the caller. */
export function VoiceCaptureScreen({ open, ...bodyProps }: VoiceCaptureScreenProps) {
  if (!open) {
    return null;
  }
  return <VoiceCaptureBody {...bodyProps} />;
}
