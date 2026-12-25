import { useCallback, useMemo } from "react";
import type { AgentSendOptions, AgentState } from "./agent-provider.tsx";
import type { AgentAttachments } from "./use-agent-attachments.ts";
import { useAgentContext, useTurnSendContext } from "./use-agent-context.ts";
import type { ComposerDraft } from "./use-composer-draft.ts";
import { useSendFailure } from "./use-send-failure.ts";

type SendContext = ReturnType<typeof useTurnSendContext>;

export type PanelSend = {
  readonly send: AgentState["send"];
  readonly sendContext: SendContext;
  readonly failureKey: number;
  readonly turnPersistedSinceSend: boolean;
  readonly attachmentsReading: boolean;
  readonly handleSend: () => void;
  readonly handleRetry: () => void;
  readonly handlePick: (text: string) => void;
};

function sendOptions(context: SendContext, attachmentIds: readonly string[]): AgentSendOptions {
  return { ...context, ...(attachmentIds.length > 0 && { attachmentIds }) };
}

export function useAgentPanelSend(
  agent: AgentState,
  draft: ComposerDraft,
  agentAttachments: AgentAttachments,
  closeUploadZones: () => void,
  { alwaysSendContext }: { readonly alwaysSendContext: boolean },
): PanelSend {
  const { error, status, turns, send: sendUntracked, retry } = agent;
  const { failureKey, turnPersistedSinceSend, markSend } = useSendFailure(
    error,
    status,
    turns.length,
  );
  const send = useCallback(
    (...args: Parameters<typeof sendUntracked>) => {
      markSend();
      return sendUntracked(...args);
    },
    [markSend, sendUntracked],
  );
  const turnSendContext = useTurnSendContext();
  const fullContext = useAgentContext();
  const sendContext = useMemo<SendContext>(
    () =>
      alwaysSendContext ? { locale: fullContext.locale, context: fullContext } : turnSendContext,
    [alwaysSendContext, fullContext, turnSendContext],
  );
  const { inputValue, setInputValue } = draft;
  const attachmentsReading = agentAttachments.blocking;

  const handleSend = useCallback(() => {
    const prompt = inputValue.trim();
    // Enter still calls handleSend directly, bypassing the disabled Send
    // button — re-check here so a still-reading attachment can't slip
    // through and hit the server's own attachmentNotReady 422 instead. A second
    // send mid-stream would abort the running turn.
    if (prompt.length === 0 || attachmentsReading || status === "streaming") {
      // skip: empty prompt, attachment still reading, or a turn is running
      return;
    }
    setInputValue("");
    const attachmentIds = agentAttachments.takeReadyIds();
    closeUploadZones();
    void send(prompt, sendOptions(sendContext, attachmentIds));
  }, [
    inputValue,
    send,
    sendContext,
    agentAttachments,
    attachmentsReading,
    status,
    closeUploadZones,
    setInputValue,
  ]);

  const handleRetry = useCallback(() => {
    markSend();
    void retry();
  }, [markSend, retry]);

  const handlePick = useCallback(
    (text: string) => {
      // skip: a pick mid-stream would abort the running turn
      if (status === "streaming") return;
      void send(text, sendContext);
    },
    [send, sendContext, status],
  );

  return {
    send,
    sendContext,
    failureKey,
    turnPersistedSinceSend,
    attachmentsReading,
    handleSend,
    handleRetry,
    handlePick,
  };
}
