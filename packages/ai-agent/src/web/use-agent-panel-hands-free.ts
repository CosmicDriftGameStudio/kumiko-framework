import { useQuery } from "@cosmicdrift/kumiko-renderer";
import { type MutableRefObject, useRef, useState } from "react";
import { SPEECH_POLICY_QN } from "../constants.ts";
import { isHandsFreeAvailable } from "../lib/agent-panel-derivations.ts";
import { lastAssistantAnswer } from "../lib/last-assistant-answer.ts";
import type { AgentState } from "./agent-provider.tsx";
import type { PanelDictation } from "./use-agent-panel-dictation.ts";
import type { PanelSend } from "./use-agent-panel-send.ts";
import { type HandsFree, useHandsFree } from "./use-hands-free.ts";
import { usePushToTalk } from "./use-push-to-talk.ts";
import { type SpeechPlayback, useSpeechPlayback } from "./use-speech-playback.ts";

export type PanelHandsFree = {
  readonly speech: SpeechPlayback | null;
  readonly handsFree: HandsFree;
  readonly handsFreeAvailable: boolean;
  readonly handsFreeRunning: boolean;
  readonly setHandsFreeButton: (button: HTMLButtonElement | null) => void;
  readonly pushToTalk: ReturnType<typeof usePushToTalk>;
};

export function useAgentPanelHandsFree(
  agent: AgentState,
  sending: PanelSend,
  dictation: PanelDictation,
  handsFreeRef: MutableRefObject<HandsFree | null>,
): PanelHandsFree {
  const { open, minimized, status, turns } = agent;
  const { send, sendContext } = sending;
  const { voice, voiceAvailable } = dictation;
  // No read-aloud button until the tenant has a speech provider that resolves.
  const speechPolicy = useQuery<{ readonly enabled: boolean }>(SPEECH_POLICY_QN, {});
  const speechEnabled = speechPolicy.data?.enabled === true;
  const speechPlayback = useSpeechPlayback(open, (outcome) =>
    handsFreeRef.current?.onPlaybackEnd(outcome),
  );
  const speech = speechEnabled ? speechPlayback : null;

  const handsFreeAvailable = isHandsFreeAvailable({
    optedIn: dictation.voiceSettings.handsFree.enabled,
    voiceAvailable,
    recorderSupported: voice.supported,
    speechEnabled,
    open,
    minimized,
  });
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const sendContextRef = useRef(sendContext);
  sendContextRef.current = sendContext;
  const [handsFreeButton, setHandsFreeButton] = useState<HTMLButtonElement | null>(null);
  const handsFree = useHandsFree({
    available: handsFreeAvailable,
    owner: handsFreeButton,
    recorder: voice,
    streaming: status === "streaming",
    streamFailed: status === "error",
    streamDone: status === "done",
    turnCount: turns.length,
    sendText: (text) => send(text, sendContextRef.current),
    lastAnswer: () => lastAssistantAnswer(turnsRef.current),
    speech: speechPlayback,
  });
  handsFreeRef.current = handsFree;
  // Read from this render's hook result, not the ref, which still holds the previous render's state.
  const handsFreeRunning = handsFree.state !== "idle";
  const pushToTalk = usePushToTalk(
    voiceAvailable && open && !minimized && !handsFreeRunning,
    {
      start: dictation.startDictation,
      stop: dictation.dictation.stop,
      pending: dictation.dictation.pending,
    },
    dictation.micButton,
  );

  return {
    speech,
    handsFree,
    handsFreeAvailable,
    handsFreeRunning,
    setHandsFreeButton,
    pushToTalk,
  };
}
