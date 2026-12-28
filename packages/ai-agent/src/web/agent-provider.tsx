import { type StreamStatus, useDispatcher, useStreamHandler } from "@cosmicdrift/kumiko-renderer";
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CONVERSATION_TURNS_QN, TURN_STREAM_QN } from "../constants.ts";
import type { AgentSuggestion } from "../lib/agent-suggestion.ts";
import { advanceStreamView, EMPTY_STREAM_VIEW } from "../lib/draft-text.ts";
import type { ProposalDecision } from "../lib/proposal-outcome.ts";
import { validStoredConversationId } from "../lib/stored-conversation-id.ts";
import type { AgentContext, AgentMode, AgentStreamFrame, AgentTurn } from "../types.ts";
import { readStoredString, writeStoredString } from "./storage.ts";
import {
  type AgentOpenMode,
  type AgentWindowState,
  readWindowState,
  writeWindowState,
} from "./window-mode.ts";

export type { AgentSuggestion };

export const CONVERSATION_ID_STORAGE_KEY = "kumiko.ai-agent.conversation-id";

export type AgentSendOptions = {
  readonly answersTurnId?: string;
  readonly modeOverride?: AgentMode;
  /** Omitted when the user switched the context chip off. */
  readonly context?: AgentContext;
  /** Always sent, so the server can localize the tool manifest without a context. */
  readonly locale: string;
  /** Ids returned by `ai-agent-attachments:write:attach` for files attached
   *  to THIS send only — see AttachmentUploadState/readyAttachmentIds. */
  readonly attachmentIds?: readonly string[];
  /** The prompt is an instruction for the model, not something the user said: no user bubble, the reply stands alone. */
  readonly hidePrompt?: boolean;
};

type TurnStreamPayload = {
  readonly conversationId: string;
  readonly prompt?: string;
  readonly modeOverride?: AgentMode;
  readonly answersTurnId?: string;
  readonly context?: AgentContext;
  readonly locale: string;
  readonly attachmentIds?: readonly string[];
  readonly hidePrompt?: boolean;
};

/** What the screen is about when the selection is not in the route (e.g. a `?cmd=<id>` query param). */
export type AgentContextFocus = {
  readonly entityName: string;
  readonly recordId: string;
  readonly label: string;
  /** Replaces the default screen-title suggestion chips while this focus is set.
   *  The viewer sees only the label while the prompt is sent as the user's message, so prompts
   *  must be self-explanatory and must not be built from raw record data. */
  readonly suggestions?: readonly AgentSuggestion[];
};

export type AgentState = {
  /** The window exists, docked, floating or minimized to its bubble. */
  readonly open: boolean;
  /** `true` also expands a minimized window; `false` closes it entirely. */
  readonly setOpen: (open: boolean) => void;
  readonly minimized: boolean;
  /** Read at unmount time: false once the window was closed or the whole provider is going away. */
  readonly isWindowOpenNow: () => boolean;
  readonly minimize: () => void;
  /** null until the user picked docked/floating themselves. */
  readonly chosenOpenMode: AgentOpenMode | null;
  readonly setOpenMode: (mode: AgentOpenMode) => void;
  readonly contextEnabled: boolean;
  readonly setContextEnabled: (enabled: boolean) => void;
  readonly conversationId: string;
  readonly turns: readonly AgentTurn[];
  /** Turns that arrived on the running stream; loaded history is never among them. */
  readonly streamedTurns: readonly AgentTurn[];
  /** True once per turn id, so a streamed navigation is carried out exactly once however often the layer remounts. */
  readonly claimNavigation: (turnId: string) => boolean;
  /** Text of the answer still streaming in; empty once a turn lands or the stream ends. Never stored. */
  readonly streamDraft: string;
  readonly status: StreamStatus;
  /** The newest send carried a visible user prompt, so a regular end without an answer is worth a hint. */
  readonly lastSendHadPrompt: boolean;
  readonly error: DispatcherError | null;
  /** Set when loading a stored conversation's turns failed; the panel offers a retry. */
  readonly loadError: DispatcherError | null;
  readonly retryLoad: () => void;
  /** `undefined` continues the conversation from its history without a new user turn. */
  readonly send: (prompt: string | undefined, options: AgentSendOptions) => Promise<void>;
  /** Sends the newest `send` of this conversation again, whichever surface started it. */
  readonly retry: () => Promise<void>;
  /** Decisions running or made on this client, by proposal turn id. Approve and reject write
   *  their turns outside the stream, so `turns` lacks them until the conversation is loaded again. */
  readonly proposalDecisions: ReadonlyMap<string, ProposalDecision>;
  /** `undefined` drops the entry, e.g. after a failed approve the plan is open again. */
  readonly setProposalDecision: (
    proposalTurnId: string,
    decision: ProposalDecision | undefined,
  ) => void;
  /** Adds a turn a write handler created outside the stream, after the turns on screen. */
  readonly appendTurn: (turn: AgentTurn) => void;
  readonly abort: () => void;
  readonly reset: () => void;
  /** Switches to an existing conversation: drops the live stream and loads its turns. */
  readonly openConversation: (conversationId: string) => void;
  readonly readOnly: boolean;
  readonly setReadOnly: (readOnly: boolean) => void;
};

const AgentStateContext = createContext<AgentState | null>(null);

// Separate from AgentState: its value changes with every stream delta, a focusing screen only needs the stable registrar.
const AgentFocusContext = createContext<AgentContextFocus | null>(null);
export type FocusHandle = {
  readonly update: (focus: AgentContextFocus) => void;
  readonly remove: () => void;
};
type RegisterFocus = (focus: AgentContextFocus) => FocusHandle;
type FocusSlot = { readonly id: symbol; readonly focus: AgentContextFocus };
const AgentFocusRegistryContext = createContext<RegisterFocus | null>(null);

/** The label names the record for the chip and may carry PII, so it never leaves the client, whoever builds the context. */
function withoutUiLabel({ label: _uiOnlyLabel, ...serverContext }: AgentContext): AgentContext {
  return serverContext;
}

export function AgentProvider({ children }: { readonly children: ReactNode }) {
  const [windowState, setWindowState] = useState<AgentWindowState>(readWindowState);
  const [contextEnabled, setContextEnabled] = useState(true);
  // Stack: the latest mounted focus wins, and when it unmounts the one below it applies again.
  // update() replaces in place, so a changed label or chip list never moves an outer focus above an inner one.
  const [focusStack, setFocusStack] = useState<readonly FocusSlot[]>([]);
  const focus = focusStack.at(-1)?.focus ?? null;
  const registerFocus = useCallback<RegisterFocus>((entry) => {
    const id = Symbol("agent-focus");
    setFocusStack((stack) => [...stack, { id, focus: entry }]);
    return {
      update: (next) =>
        setFocusStack((stack) =>
          stack.map((slot) => (slot.id === id ? { id, focus: next } : slot)),
        ),
      remove: () => setFocusStack((stack) => stack.filter((slot) => slot.id !== id)),
    };
  }, []);
  const dispatcher = useDispatcher();
  // Read once: whether the id came from storage decides if the mount effect has turns to load.
  const [restoredId] = useState(() =>
    validStoredConversationId(readStoredString("session", CONVERSATION_ID_STORAGE_KEY)),
  );
  const [conversationId, setConversationId] = useState(() => restoredId ?? crypto.randomUUID());
  const [committed, setCommitted] = useState<readonly AgentTurn[]>([]);
  // Kept here, not in the proposal card: a card remount (drawer minimized on a phone, breakpoint
  // switch between floating window and drawer) must not offer an already decided plan again.
  const [proposalDecisions, setProposalDecisions] = useState<ReadonlyMap<string, ProposalDecision>>(
    () => new Map(),
  );
  const [readOnly, setReadOnly] = useState(false);
  const [lastSendHadPrompt, setLastSendHadPrompt] = useState(false);
  const [loadError, setLoadError] = useState<DispatcherError | null>(null);
  const stream = useStreamHandler<AgentStreamFrame>(TURN_STREAM_QN, undefined, {
    autoStart: false,
  });

  // Folded incrementally: a delta frame costs its own line, and `turnFrames` keeps its identity until a turn lands.
  const [foldedStream, setFoldedStream] = useState(() => ({
    chunks: stream.chunks,
    view: advanceStreamView(EMPTY_STREAM_VIEW, stream.chunks),
  }));
  let streamView = foldedStream.view;
  if (foldedStream.chunks !== stream.chunks) {
    streamView = advanceStreamView(foldedStream.view, stream.chunks);
    setFoldedStream({ chunks: stream.chunks, view: streamView });
  }

  // Delta frames are ephemeral drafts; only persisted turns are shown until a draft bubble exists.
  // One turn per id, the newest wins: a retry's error turn can repeat the id of the one before.
  const turns = useMemo(() => {
    const byId = new Map<string, AgentTurn>();
    for (const turn of [...committed, ...streamView.turnFrames]) {
      byId.set(turn.id, turn);
    }
    return [...byId.values()];
  }, [committed, streamView.turnFrames]);
  // Cards and retries call send/appendTurn from closures older than the newest render.
  const streamedRef = useRef(streamView.turnFrames);
  streamedRef.current = streamView.turnFrames;
  const statusRef = useRef(stream.status);
  statusRef.current = stream.status;

  const navigatedTurnIds = useRef(new Set<string>());
  const claimNavigation = useCallback((turnId: string) => {
    if (navigatedTurnIds.current.has(turnId)) return false;
    navigatedTurnIds.current.add(turnId);
    return true;
  }, []);

  const streamDraft = stream.status === "streaming" ? streamView.draftText : "";

  // Only the newest load may write; a switch meanwhile makes older answers stale.
  const loadToken = useRef(0);

  const currentConversationId = useRef(conversationId);

  const adoptConversationId = useCallback((id: string) => {
    currentConversationId.current = id;
    setConversationId(id);
    writeStoredString("session", CONVERSATION_ID_STORAGE_KEY, id);
  }, []);

  const lastSendRef = useRef<{
    readonly prompt: string | undefined;
    readonly options: AgentSendOptions;
  } | null>(null);

  const loadTurns = useCallback(
    async (id: string, fallbackToNewId: boolean) => {
      const token = ++loadToken.current;
      setLoadError(null);
      const result = await dispatcher.query<{ readonly turns: readonly AgentTurn[] }>(
        CONVERSATION_TURNS_QN,
        { conversationId: id },
      );
      if (token !== loadToken.current) return;
      if (!result.isSuccess) {
        setLoadError(result.error);
        return;
      }
      if (result.data.turns.length === 0) {
        // A conversation the user has sent into since keeps its id.
        if (fallbackToNewId && lastSendRef.current === null) {
          adoptConversationId(crypto.randomUUID());
        }
        return;
      }
      const loaded = result.data.turns;
      const loadedIds = new Set(loaded.map((turn) => turn.id));
      // An answer that arrives after a send also holds turns already on screen.
      setCommitted((current) => [...loaded, ...current.filter((turn) => !loadedIds.has(turn.id))]);
    },
    [dispatcher, adoptConversationId],
  );

  // Mount only: later id changes come through reset/openConversation, which load themselves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only restore
  // biome-ignore lint/plugin: one-shot restore of the stored conversation on mount, imperative query
  useEffect(() => {
    if (restoredId === null) {
      writeStoredString("session", CONVERSATION_ID_STORAGE_KEY, conversationId);
      return;
    }
    void loadTurns(restoredId, true);
  }, []);

  // A card's mutation resolves after the user may have left its conversation; its closure must not revive it.
  const isStaleConversation = useCallback(
    () => conversationId !== currentConversationId.current,
    [conversationId],
  );

  const send = useCallback(
    async (prompt: string | undefined, options: AgentSendOptions) => {
      if (isStaleConversation()) return;
      lastSendRef.current = { prompt, options };
      setLastSendHadPrompt(prompt !== undefined && options.hidePrompt !== true);
      // start() clears `chunks`, so freeze what is already on screen first.
      const streamed = streamedRef.current;
      setCommitted((current) => [...current, ...streamed]);
      const mode = readOnly ? "read-only" : options.modeOverride;
      const payload: TurnStreamPayload = {
        conversationId,
        ...(prompt !== undefined && { prompt }),
        locale: options.locale,
        ...(options.context !== undefined && { context: withoutUiLabel(options.context) }),
        ...(options.answersTurnId !== undefined && { answersTurnId: options.answersTurnId }),
        ...(mode !== undefined && { modeOverride: mode }),
        ...(options.hidePrompt === true && { hidePrompt: true }),
        ...(options.attachmentIds &&
          options.attachmentIds.length > 0 && { attachmentIds: options.attachmentIds }),
      };
      await stream.start(payload);
    },
    [conversationId, readOnly, stream, isStaleConversation],
  );

  const retry = useCallback(async () => {
    const last = lastSendRef.current;
    if (last !== null) await send(last.prompt, last.options);
  }, [send]);

  const setProposalDecision = useCallback(
    (proposalTurnId: string, decision: ProposalDecision | undefined) => {
      setProposalDecisions((current) => {
        const next = new Map(current);
        if (decision === undefined) next.delete(proposalTurnId);
        else next.set(proposalTurnId, decision);
        return next;
      });
    },
    [],
  );

  const appendTurn = useCallback(
    (turn: AgentTurn) => {
      if (isStaleConversation()) return;
      // A running answer must not be reset; the appended turn goes before it.
      if (statusRef.current === "streaming") {
        setCommitted((current) => [...current, turn]);
        return;
      }
      // reset() clears `chunks`, so freeze what is already on screen first, like send().
      const streamed = streamedRef.current;
      setCommitted((current) => [...current, ...streamed, turn]);
      stream.reset();
    },
    [stream, isStaleConversation],
  );

  const reset = useCallback(() => {
    lastSendRef.current = null;
    setCommitted([]);
    stream.reset();
    loadToken.current++;
    setLoadError(null);
    adoptConversationId(crypto.randomUUID());
  }, [stream, adoptConversationId]);

  const openConversation = useCallback(
    (id: string) => {
      lastSendRef.current = null;
      setCommitted([]);
      stream.reset();
      adoptConversationId(id);
      void loadTurns(id, false);
    },
    [stream, adoptConversationId, loadTurns],
  );

  const retryLoad = useCallback(() => {
    void loadTurns(conversationId, false);
  }, [loadTurns, conversationId]);

  const setOpen = useCallback((open: boolean) => {
    setWindowState((current) => ({ ...current, open, minimized: false }));
  }, []);
  const minimize = useCallback(() => {
    setWindowState((current) => ({ ...current, open: true, minimized: true }));
  }, []);
  const setOpenMode = useCallback((openMode: AgentOpenMode) => {
    setWindowState((current) => ({ ...current, openMode }));
  }, []);

  // Assigned during render so a body unmounting in the same commit as a close sees the new value.
  // The provider's own cleanup runs before its children's, so a full unmount reads false too.
  const windowOpenRef = useRef(windowState.open);
  windowOpenRef.current = windowState.open;
  // biome-ignore lint/plugin: marks the window as gone when the provider unmounts
  useEffect(() => {
    windowOpenRef.current = windowState.open;
    return () => {
      windowOpenRef.current = false;
    };
  }, [windowState.open]);
  const isWindowOpenNow = useCallback(() => windowOpenRef.current, []);

  // biome-ignore lint/plugin: DOM integration: mirrors the window state into browser storage
  useEffect(() => {
    writeWindowState(windowState);
  }, [windowState]);

  const value = useMemo<AgentState>(
    () => ({
      open: windowState.open,
      setOpen,
      minimized: windowState.minimized,
      isWindowOpenNow,
      minimize,
      chosenOpenMode: windowState.openMode,
      setOpenMode,
      contextEnabled,
      setContextEnabled,
      conversationId,
      turns,
      streamedTurns: streamView.turnFrames,
      claimNavigation,
      proposalDecisions,
      setProposalDecision,
      streamDraft,
      status: stream.status,
      lastSendHadPrompt,
      error: stream.error,
      loadError,
      retryLoad,
      send,
      retry,
      appendTurn,
      abort: stream.abort,
      reset,
      openConversation,
      readOnly,
      setReadOnly,
    }),
    [
      windowState,
      setOpen,
      isWindowOpenNow,
      minimize,
      setOpenMode,
      contextEnabled,
      conversationId,
      turns,
      streamView.turnFrames,
      claimNavigation,
      proposalDecisions,
      setProposalDecision,
      streamDraft,
      stream.status,
      lastSendHadPrompt,
      stream.error,
      loadError,
      retryLoad,
      stream.abort,
      send,
      retry,
      appendTurn,
      reset,
      openConversation,
      readOnly,
    ],
  );

  return (
    <AgentStateContext.Provider value={value}>
      <AgentFocusRegistryContext.Provider value={registerFocus}>
        <AgentFocusContext.Provider value={focus}>{children}</AgentFocusContext.Provider>
      </AgentFocusRegistryContext.Provider>
    </AgentStateContext.Provider>
  );
}

export function useAgentState(): AgentState {
  const context = useContext(AgentStateContext);
  if (!context) {
    throw new Error("useAgentState must be used within an AgentProvider");
  }
  return context;
}

export function useAgentFocus(): AgentContextFocus | null {
  return useContext(AgentFocusContext);
}

export function useRegisterAgentFocus(): RegisterFocus {
  const register = useContext(AgentFocusRegistryContext);
  if (!register) {
    throw new Error("useRegisterAgentFocus must be used within an AgentProvider");
  }
  return register;
}
