import { useLocale, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import { appendDictationTranscript, micTitle } from "../lib/agent-panel-derivations.ts";
import type { AgentState } from "./agent-provider.tsx";
import { useAudioLevel } from "./use-audio-level.ts";
import type { ComposerDraft } from "./use-composer-draft.ts";
import type { HandsFree } from "./use-hands-free.ts";
import { type LiveTranscriptionState, useLiveTranscription } from "./use-live-transcription.ts";
import { useTranscribePolicy } from "./use-transcribe-policy.ts";
import { useVoiceRecorder, type VoiceRecorderState } from "./use-voice-recorder.ts";
import { useVoiceSettings, type VoiceSettings } from "./use-voice-settings.ts";

export const AUTO_SEND_DELAY_MS = 2500;

export type PanelDictation = {
  readonly voiceSettings: VoiceSettings;
  readonly voice: VoiceRecorderState;
  readonly live: LiveTranscriptionState;
  readonly dictation: VoiceRecorderState;
  readonly audioLevel: number;
  readonly voiceAvailable: boolean;
  readonly autoSendPending: boolean;
  readonly cancelAutoSend: () => void;
  readonly liveErrorAcknowledged: boolean;
  readonly micLabel: string;
  readonly micButton: HTMLButtonElement | null;
  readonly setMicButton: (button: HTMLButtonElement | null) => void;
  readonly startDictation: () => void;
  readonly toggleDictation: () => void;
};

function useAutoSendAfterDictation(
  autoSendPending: boolean,
  status: AgentState["status"],
  handleSendRef: MutableRefObject<() => void>,
  cancelAutoSend: () => void,
): void {
  // biome-ignore lint/plugin: timer: fires the auto-send after the cancel window, no framework equivalent
  useEffect(() => {
    // The pending flag stays set while a reply streams; the delay restarts once it ends.
    if (!autoSendPending || status === "streaming") {
      // skip: nothing pending, or the reply is still streaming
      return;
    }
    const timer = setTimeout(() => {
      cancelAutoSend();
      handleSendRef.current();
    }, AUTO_SEND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [autoSendPending, status, handleSendRef, cancelAutoSend]);
}

export function useAgentPanelDictation(
  agent: AgentState,
  setInputValue: ComposerDraft["setInputValue"],
  handleSend: () => void,
  handsFreeRef: MutableRefObject<HandsFree | null>,
): PanelDictation {
  const t = useTranslation();
  const voiceSettings = useVoiceSettings();
  const sendAfterDictation = voiceSettings.sendAfterDictation;
  const [autoSendPending, setAutoSendPending] = useState(false);
  const cancelAutoSend = useCallback(() => setAutoSendPending(false), []);
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  const sendAfterDictationRef = useRef(sendAfterDictation.enabled);
  sendAfterDictationRef.current = sendAfterDictation.enabled;

  // The transcript is appended for the user to edit; it is only sent on its own
  // when the user opted into sendAfterDictation, and typing or cancel stops that.
  // An interrupted dictation may lack the words that change its meaning, so it is never sent.
  const appendTranscript = useCallback(
    (text: string, options?: { readonly interrupted: boolean }) => {
      const isInterrupted = options?.interrupted === true;
      if (!isInterrupted && handsFreeRef.current?.onTranscript(text)) {
        // skip: hands-free mode consumed the transcript
        return;
      }
      const transcript = text.trim();
      if (transcript.length === 0) {
        // skip: nothing was recognised
        return;
      }
      setInputValue((current) => appendDictationTranscript(current, transcript));
      if (sendAfterDictationRef.current && !isInterrupted) {
        setAutoSendPending(true);
      }
    },
    [setInputValue, handsFreeRef],
  );
  const voice = useVoiceRecorder(appendTranscript, agent.isWindowOpenNow);
  const locale = useLocale().locale();
  const live = useLiveTranscription(appendTranscript, locale);
  // No mic until the tenant has a transcribe provider that resolves.
  const transcribePolicy = useTranscribePolicy();
  // A failed live attempt (socket not wired, blocked, provider down) falls back to the recorded
  // take for the rest of this panel's life instead of leaving the mic button broken.
  const dictation: VoiceRecorderState =
    transcribePolicy.streaming && live.supported && !live.failed ? live : voice;
  const audioLevel = useAudioLevel(dictation.stream ?? voice.stream, (level) =>
    handsFreeRef.current?.feedLevel(level),
  );
  const voiceAvailable = dictation.supported && transcribePolicy.enabled;
  // The live failure is shown once; the next attempt already runs on the recorded take.
  const [liveErrorAcknowledged, setLiveErrorAcknowledged] = useState(false);
  const [micButton, setMicButton] = useState<HTMLButtonElement | null>(null);
  const startRecording = dictation.start;
  const startDictation = useCallback(() => {
    setAutoSendPending(false);
    setLiveErrorAcknowledged(true);
    startRecording();
  }, [startRecording]);
  const toggleDictation = dictation.recording ? dictation.stop : startDictation;

  useAutoSendAfterDictation(autoSendPending, agent.status, handleSendRef, cancelAutoSend);

  return {
    voiceSettings,
    voice,
    live,
    dictation,
    audioLevel,
    voiceAvailable,
    autoSendPending,
    cancelAutoSend,
    liveErrorAcknowledged,
    micLabel: micTitle(t, dictation),
    micButton,
    setMicButton,
    startDictation,
    toggleDictation,
  };
}
