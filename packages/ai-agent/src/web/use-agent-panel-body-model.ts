import { useLocale, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { useIsNarrowViewport } from "@cosmicdrift/kumiko-renderer/web";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { isCameraAvailable } from "../lib/agent-panel-derivations.ts";
import { genericSuggestion } from "../lib/agent-suggestion.ts";
import { groupTurnsByRole, type TurnGroup } from "../lib/group-turns.ts";
import { visibleTranscriptTurns } from "../lib/proposal-outcome.ts";
import type { Translate } from "../lib/translate.ts";
import {
  type AgentState,
  type AgentSuggestion,
  useAgentFocus,
  useAgentState,
} from "./agent-provider.tsx";
import { type TextSetupGap, useTextSetupGap } from "./agent-setup-notice.tsx";
import { type AgentAttachments, useAgentAttachments } from "./use-agent-attachments.ts";
import { type PanelDictation, useAgentPanelDictation } from "./use-agent-panel-dictation.ts";
import { type PanelHandsFree, useAgentPanelHandsFree } from "./use-agent-panel-hands-free.ts";
import { type PanelSend, useAgentPanelSend } from "./use-agent-panel-send.ts";
import type { ComposerDraft } from "./use-composer-draft.ts";
import type { HandsFree } from "./use-hands-free.ts";
import { type SlashCommandMenu, useSlashCommandMenu } from "./use-slash-command-menu.ts";

export type UploadPanels = {
  readonly showAttach: boolean;
  readonly toggleAttach: () => void;
  readonly showCamera: boolean;
  readonly setShowCamera: (show: boolean) => void;
  readonly toggleCameraOrPhotoPicker: () => void;
  readonly showPhotoPicker: boolean;
  readonly cameraAvailable: boolean;
  readonly cameraInPanel: boolean;
};

export type AgentPanelModel = {
  readonly t: Translate;
  readonly locale: string;
  readonly agent: AgentState;
  readonly draft: ComposerDraft;
  readonly setupGap: TextSetupGap | null;
  readonly uploads: AgentAttachments;
  readonly panels: UploadPanels;
  readonly sending: PanelSend;
  readonly dictation: PanelDictation;
  readonly handsFreeMode: PanelHandsFree;
  readonly slashMenu: SlashCommandMenu;
  readonly suggestions: readonly AgentSuggestion[];
  readonly turnGroups: readonly TurnGroup[];
  /** The stream of a prompted send ended regularly and the user's question is still the last thing on screen. */
  readonly answerMissing: boolean;
  readonly bottomRef: RefObject<HTMLDivElement | null>;
  // Computed once per render: the timed-out check runs per reading attachment and each call must
  // see the same "now", or a badge could flip tone mid-render depending on map order.
  readonly now: number;
  readonly compact: boolean;
};

function useUploadPanels(uploads: AgentAttachments): {
  readonly panels: UploadPanels;
  readonly closeUploadZones: () => void;
} {
  const narrowViewport = useIsNarrowViewport();
  const [showAttach, setShowAttach] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const [showPhotoPicker, setShowPhotoPicker] = useState(false);
  const closeUploadZones = useCallback(() => {
    setShowAttach(false);
    setShowPhotoPicker(false);
  }, []);
  const cameraInPanel =
    !narrowViewport && typeof navigator.mediaDevices?.getUserMedia === "function";
  const panels: UploadPanels = {
    showAttach,
    toggleAttach: () => setShowAttach((current) => !current),
    showCamera,
    setShowCamera,
    toggleCameraOrPhotoPicker: () =>
      cameraInPanel ? setShowCamera(true) : setShowPhotoPicker((current) => !current),
    showPhotoPicker,
    cameraAvailable: isCameraAvailable(uploads.policy),
    // Desktop gets the in-panel preview; a phone hands over to the native camera through the file input.
    cameraInPanel,
  };
  return { panels, closeUploadZones };
}

function usePinTranscriptToBottom(agent: AgentState): RefObject<HTMLDivElement | null> {
  const bottomRef = useRef<HTMLDivElement>(null);
  const { turns, status } = agent;
  const streaming = status === "streaming";
  // Pins new content to the bottom of the transcript instead of leaving the
  // reader stranded at the top of a scroll container that grew underneath
  // them: a chat grows from the bottom. Skips the
  // empty transcript so mount doesn't scroll a container with nothing in it.
  // biome-ignore lint/plugin: DOM integration: scrolls a ref into view, no framework query/mutation equivalent
  useEffect(() => {
    if (turns.length === 0 && !streaming) {
      // skip: nothing to pin in an empty transcript
      return;
    }
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [turns, streaming]);
  return bottomRef;
}

export function useAgentPanelBodyModel(
  draft: ComposerDraft,
  { compact }: { readonly compact: boolean },
): AgentPanelModel {
  const t = useTranslation();
  const agent = useAgentState();
  const setupGap = useTextSetupGap(agent.open);
  const uploads = useAgentAttachments(draft, agent.conversationId);
  const { panels, closeUploadZones } = useUploadPanels(uploads);
  const sending = useAgentPanelSend(agent, draft, uploads, closeUploadZones, {
    alwaysSendContext: compact,
  });
  const handsFreeRef = useRef<HandsFree | null>(null);
  const dictation = useAgentPanelDictation(
    agent,
    draft.setInputValue,
    sending.handleSend,
    handsFreeRef,
  );
  const handsFreeMode = useAgentPanelHandsFree(agent, sending, dictation, handsFreeRef);
  const visibleTurns = visibleTranscriptTurns(agent.turns);
  const turnGroups = groupTurnsByRole(visibleTurns);
  // Only a stream seen to end here counts: a loaded history cannot tell an unanswered question from a run still going.
  const answerMissing =
    agent.status === "done" && agent.lastSendHadPrompt && visibleTurns.at(-1)?.role === "user";
  const now = uploads.now;
  const locale = useLocale().locale();
  const bottomRef = usePinTranscriptToBottom(agent);
  const slashMenu = useSlashCommandMenu(draft, t);

  const focusSuggestions = useAgentFocus()?.suggestions;
  const suggestions =
    focusSuggestions && focusSuggestions.length > 0 ? focusSuggestions : [genericSuggestion(t)];

  return {
    t,
    locale,
    agent,
    draft,
    setupGap,
    uploads,
    panels,
    sending,
    dictation,
    handsFreeMode,
    slashMenu,
    suggestions,
    turnGroups,
    answerMissing,
    bottomRef,
    now,
    compact,
  };
}
