// AgentTrigger + AgentLayer — DOM tests against a fake Dispatcher whose
// stream() is a real async generator (same pattern as ai-pipeline's
// policy-editor-screen.test.tsx: jsdom render + real
// DispatcherProvider/PrimitivesProvider wiring, no backend). Turns are
// never injected as props — they flow through useStreamHandler exactly as
// they would from a live SSE stream, so these pin the real state machine:
// clarify round-trip, proposal approve/approve-always gating by feature +
// risk, the hostile-label defense, and a failed approve leaving the
// card actionable.

import { expect, mock } from "bun:test";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  kumikoDefaultTranslations,
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
  UserRolesProvider,
} from "@cosmicdrift/kumiko-renderer";
import type {
  Dispatcher,
  DispatcherStatus,
  WriteResult,
} from "@cosmicdrift/kumiko-renderer/headless";
import { createStore } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type { AttachmentPolicy, AttachmentStatusEntry } from "../../attachments.ts";
import { ATTACHMENT_POLICY_QN, ATTACHMENT_STATUS_QN } from "../../attachments.ts";
import {
  APPROVE_ALWAYS_QN,
  APPROVE_QN,
  CAPABILITY_AVAILABILITY_QN,
  CONVERSATION_LIST_QN,
  CONVERSATION_TURNS_QN,
  HANDS_FREE_CONFIG_KEY,
  PERMISSION_LIST_QN,
  SEND_AFTER_DICTATION_CONFIG_KEY,
  SLASH_COMMANDS_QN,
  SPEECH_POLICY_QN,
  TRANSCRIBE_POLICY_QN,
} from "../../constants.ts";
import { AI_AGENT_I18N } from "../../i18n/index.ts";
import type { AvailableSlashCommand } from "../../slash-command-types.ts";
import type { AgentStreamFrame, AgentTurn, ProposedToolCall } from "../../types.ts";
import { isAgentTurnFrame } from "../../types.ts";
import { AgentLayer, type AgentLayerProps } from "../agent-layer.tsx";
import { AgentProvider, useAgentState } from "../agent-provider.tsx";
import { AgentTrigger, type AgentTriggerAppearance } from "../agent-trigger.tsx";
import type { AgentOpenMode } from "../window-mode.ts";

export type StreamCall = { readonly type: string; readonly payload: unknown };

export type WriteCall = { readonly type: string; readonly payload: unknown };

export const UPLOADED_FILE_REF_ID = "0b1c5d7e-3f4a-4b6c-8d9e-1a2b3c4d5e6f";

export function uploadedFileResponse(): Response {
  return new Response(JSON.stringify({ id: UPLOADED_FILE_REF_ID }), {
    status: 201,
    headers: { "Content-Type": "application/json" },
  });
}

export const ATTACHMENT_POLICY_DISABLED: AttachmentPolicy = {
  enabled: false,
  types: [],
  maxAttachmentsPerConversation: 0,
  maxBytesPerConversation: 0,
};

export function makeDispatcher(options: {
  readonly streamScripts?: readonly (readonly AgentStreamFrame[])[];
  /** Makes every stream hang: it yields the first turn, waits for the gate, yields the rest, then never ends. */
  readonly streamGate?: Promise<void>;
  readonly writeResult?: WriteResult;
  readonly permissionRows?: readonly { readonly handlerQn: string }[];
  /** Paged permission list keyed by request cursor ("" = first page); wins over `permissionRows`. */
  readonly permissionPages?: Readonly<
    Record<
      string,
      {
        readonly rows: readonly { readonly handlerQn: string }[];
        readonly nextCursor: string | null;
      }
    >
  >;
  readonly attachmentPolicy?: AttachmentPolicy;
  /** Status queries never answer, like a connection that stalled mid-request. */
  readonly attachmentStatusHangs?: boolean;
  /** A function answers per status query, called with the 1-based count of status queries so far. */
  readonly attachmentStatusEntries?:
    | readonly AttachmentStatusEntry[]
    | ((statusQueryNumber: number) => readonly AttachmentStatusEntry[]);
  readonly speechEnabled?: boolean;
  /** Text entry of the capability-availability query; defaults to available. */
  readonly textAvailability?: {
    readonly available: boolean;
    readonly reason?: unknown;
    readonly hasConnection?: boolean;
  };
  /** Answer of the transcribe-policy query; the mic only renders when it resolves. */
  readonly transcribeEnabled?: boolean;
  /** The transcribe-policy query reports live (WebSocket) dictation as available. */
  readonly transcribeStreaming?: boolean;
  /** The user's sendAfterDictation config as `config:query:values` reports it. */
  readonly sendAfterDictation?: boolean;
  /** The user's handsFree config as `config:query:values` reports it. */
  readonly handsFree?: boolean;
  /** Answer of the conversation-turns query (reload restore); defaults to none. */
  readonly conversationTurns?: readonly AgentTurn[];
  /** Rows of the conversation list query. */
  readonly conversationRows?: readonly {
    readonly id: string;
    readonly conversationId: string;
    readonly title: string;
    readonly lastActivityAt: string;
  }[];
  /** The first N conversation-turns queries fail. */
  readonly conversationTurnsFailures?: number;
  /** Holds the stored conversation's turns back until it resolves. */
  readonly conversationTurnsGate?: Promise<void>;
  /** Holds every write back until it resolves. */
  readonly writeGate?: Promise<void>;
  /** Every stream call fails with this error after yielding its scripted turns; a function picks it per call (1-based). */
  readonly streamFailure?: Error | ((callNumber: number) => Error);
  readonly slashCommands?: readonly AvailableSlashCommand[];
}): {
  readonly dispatcher: Dispatcher;
  readonly streamCalls: StreamCall[];
  readonly writeCalls: WriteCall[];
  readonly queryCalls: { readonly type: string; readonly payload: unknown }[];
} {
  const {
    streamScripts = [],
    streamGate,
    writeResult,
    permissionRows = [],
    permissionPages,
    attachmentPolicy = ATTACHMENT_POLICY_DISABLED,
    attachmentStatusEntries = [],
    attachmentStatusHangs = false,
    speechEnabled = false,
    textAvailability = { available: true },
    transcribeEnabled = true,
    transcribeStreaming = false,
    sendAfterDictation = false,
    handsFree = false,
    conversationTurns = [],
    conversationRows = [],
    conversationTurnsFailures = 0,
    writeGate,
    conversationTurnsGate,
    streamFailure,
    slashCommands = [],
  } = options;
  let turnsQueriesSeen = 0;
  let statusQueriesSeen = 0;
  const queryCalls: { readonly type: string; readonly payload: unknown }[] = [];
  const streamCalls: StreamCall[] = [];
  const writeCalls: WriteCall[] = [];
  const statusStore = createStore<DispatcherStatus>("online");

  // Every proposal call fed via streamScripts defaults to ok:true on approve
  // — the same shape the real server returns for an all-succeeded batch — so
  // tests only pass an explicit `writeResult` when they need a failure.
  const proposalCallsByTurnId = new Map<string, readonly ProposedToolCall[]>();
  for (const script of streamScripts) {
    for (const turn of script) {
      if (isAgentTurnFrame(turn) && turn.payload.kind === "proposal") {
        proposalCallsByTurnId.set(turn.id, turn.payload.calls);
      }
    }
  }

  const dispatcher = {
    write: (async (type: string, payload: unknown): Promise<WriteResult> => {
      writeCalls.push({ type, payload });
      await writeGate;
      if (writeResult !== undefined) {
        return writeResult;
      }
      if (type === APPROVE_QN || type === APPROVE_ALWAYS_QN) {
        const { proposalTurnId } = payload as { readonly proposalTurnId?: string };
        const calls =
          proposalTurnId === undefined ? [] : (proposalCallsByTurnId.get(proposalTurnId) ?? []);
        const results = calls.map((call) => ({ toolCallId: call.toolCallId, ok: true }));
        return { isSuccess: true, data: { results } };
      }
      return { isSuccess: true, data: {} };
    }) as Dispatcher["write"],
    // AgentSettings (always mounted inside AgentLayer's settings section,
    // collapsed or not) queries the permission list on mount — answer it
    // instead of throwing, since these tests aren't about the settings panel.
    query: (async (type: string, payload: unknown) => {
      queryCalls.push({ type, payload });
      if (type === PERMISSION_LIST_QN) {
        if (permissionPages !== undefined) {
          const cursor = (payload as { readonly cursor?: string }).cursor ?? "";
          return {
            isSuccess: true,
            data: permissionPages[cursor] ?? { rows: [], nextCursor: null },
          };
        }
        return { isSuccess: true, data: { rows: permissionRows } };
      }
      // AgentLayer's composer footer queries the attachment policy on mount
      // to decide whether to show the attach toggle — defaults to the
      // feature disabled so attachment-unrelated tests keep seeing the
      // footer they already assert on.
      if (type === ATTACHMENT_POLICY_QN) {
        return { isSuccess: true, data: attachmentPolicy };
      }
      // Queried once a ready-uploaded attachment's delivery is "ingest" (see
      // completeAttachmentUpload) — only reached by tests that actually
      // drive an ingest-delivered upload through the UploadZone.
      if (type === SPEECH_POLICY_QN) {
        return { isSuccess: true, data: { enabled: speechEnabled } };
      }
      if (type === CAPABILITY_AVAILABILITY_QN) {
        return { isSuccess: true, data: { capabilities: { text: textAvailability } } };
      }
      if (type === TRANSCRIBE_POLICY_QN) {
        return {
          isSuccess: true,
          data: { enabled: transcribeEnabled, streaming: transcribeStreaming },
        };
      }
      if (type === "config:query:values") {
        return {
          isSuccess: true,
          data: {
            [SEND_AFTER_DICTATION_CONFIG_KEY]: { value: sendAfterDictation, scope: "user" },
            [HANDS_FREE_CONFIG_KEY]: { value: handsFree, scope: "user" },
          },
        };
      }
      if (type === CONVERSATION_LIST_QN) {
        return { isSuccess: true, data: { rows: conversationRows } };
      }
      if (type === CONVERSATION_TURNS_QN) {
        turnsQueriesSeen += 1;
        await conversationTurnsGate;
        if (turnsQueriesSeen <= conversationTurnsFailures) {
          return {
            isSuccess: false,
            error: {
              code: "unavailable",
              i18nKey: "errors.unavailable",
              message: "offline",
              details: {},
            },
          };
        }
        return { isSuccess: true, data: { turns: conversationTurns } };
      }
      if (type === ATTACHMENT_STATUS_QN) {
        statusQueriesSeen += 1;
        if (attachmentStatusHangs) return new Promise<never>(() => {});
        const entries =
          typeof attachmentStatusEntries === "function"
            ? attachmentStatusEntries(statusQueriesSeen)
            : attachmentStatusEntries;
        return { isSuccess: true, data: { entries } };
      }
      if (type === SLASH_COMMANDS_QN) return { isSuccess: true, data: { commands: slashCommands } };
      throw new Error(`unexpected query in test: ${type}`);
    }) as Dispatcher["query"],
    batch: (async () => ({ isSuccess: true, results: [] })) as Dispatcher["batch"],
    statusStore,
    async *stream(type: string, payload: unknown) {
      streamCalls.push({ type, payload });
      const turns = streamScripts[streamCalls.length - 1] ?? [];
      for (const [index, turn] of turns.entries()) {
        if (index === 1) await streamGate;
        yield turn;
      }
      if (streamFailure !== undefined) {
        throw typeof streamFailure === "function"
          ? streamFailure(streamCalls.length)
          : streamFailure;
      }
      if (streamGate !== undefined) {
        if (turns.length < 2) await streamGate;
        await new Promise<never>(() => {});
      }
    },
    pendingWrites: () => [],
    pendingFiles: () => [],
    // @cast-boundary test-stub — only write/query/batch/statusStore/stream
    // are exercised by AgentProvider/AgentLayer/turn-cards.
  } as unknown as Dispatcher;

  return { dispatcher, streamCalls, writeCalls, queryCalls };
}

export const stubResolver = createStaticLocaleResolver();

export const AI_AGENT_TRANSLATIONS = translationsByLocaleFromKeys(AI_AGENT_I18N);

export function englishText(key: string): string {
  const text = AI_AGENT_I18N[key]?.en;
  if (text === undefined) throw new Error(`no English text for ${key}`);
  return text;
}

export const FEATURES_WITH_EDIT: readonly FeatureSchema[] = [
  { featureName: "ai-agent-edit", entities: {}, screens: [] },
];

export const MORE_MENU_TRIGGER = "ai-agent-more";

// Always present while the menu is open, so it doubles as the "is open" probe.
export const MENU_PROBE_TEST_ID = "ai-agent-conversations-toggle";

// The overflow menu is a Radix dropdown: it opens on pointerdown and portals to document.body,
// so its items are looked up on `screen`, not inside the layer.
export function openMoreMenu(layer: HTMLElement): void {
  if (screen.queryByTestId(MENU_PROBE_TEST_ID) !== null) return;
  fireEvent.pointerDown(within(layer).getByTestId(MORE_MENU_TRIGGER), {
    button: 0,
    ctrlKey: false,
  });
}

export async function clickMoreAction(layer: HTMLElement, testId: string): Promise<void> {
  openMoreMenu(layer);
  fireEvent.click(await screen.findByTestId(testId));
}

export async function expectMoreAction(layer: HTMLElement, testId: string): Promise<void> {
  openMoreMenu(layer);
  expect(await screen.findByTestId(testId)).toBeTruthy();
}

export function clickSettingsToggle(layer: HTMLElement): void {
  fireEvent.click(within(layer).getByTestId("ai-agent-settings-toggle"));
}

/** Stands in for the SSE stream: `emit(entity)` wakes every query subscribed to that entity. */
export function createLiveFeed(): {
  readonly subscribe: LiveEventSubscriber;
  readonly emit: (entity: string) => void;
} {
  const listeners = new Map<string, Set<() => void>>();
  return {
    subscribe: (entity, listener) => {
      const entityListeners = listeners.get(entity) ?? new Set<() => void>();
      listeners.set(entity, entityListeners);
      const wrapped = () =>
        listener({
          type: entity,
          data: {
            aggregateType: entity,
            eventType: LIVE_RESYNC_EVENT_TYPE,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        });
      entityListeners.add(wrapped);
      return () => entityListeners.delete(wrapped);
    },
    emit: (entity) => {
      for (const listener of listeners.get(entity) ?? []) listener();
    },
  };
}

export function renderAgentTree(
  dispatcher: Dispatcher,
  features: readonly FeatureSchema[] = [],
  options: {
    readonly route?: NavApi["route"];
    readonly extraTranslations?: ReturnType<typeof translationsByLocaleFromKeys>;
    readonly navigate?: NavApi["navigate"];
    readonly hrefFor?: NavApi["hrefFor"];
    readonly defaultMode?: AgentOpenMode;
    readonly extra?: ReactNode;
    readonly roles?: readonly string[];
    readonly liveFeed?: LiveEventSubscriber;
    readonly layerProps?: AgentLayerProps;
    readonly appearance?: AgentTriggerAppearance;
  } = {},
): ReturnType<typeof render> {
  const nav: NavApi = {
    route: options.route,
    navigate: options.navigate ?? mock(),
    replace: mock(),
    hrefFor: options.hrefFor ?? (() => "/"),
    searchParams: {},
    setSearchParams: mock(),
  };
  const fallbackBundles =
    options.extraTranslations === undefined
      ? [kumikoDefaultTranslations, AI_AGENT_TRANSLATIONS]
      : [kumikoDefaultTranslations, AI_AGENT_TRANSLATIONS, options.extraTranslations];
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider resolver={stubResolver} fallbackBundles={fallbackBundles}>
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcher}>
          <AppFeaturesProvider features={features}>
            <UserRolesProvider roles={options.roles}>
              <NavProvider value={nav}>
                {options.liveFeed === undefined ? (
                  <AgentProvider>{children}</AgentProvider>
                ) : (
                  <LiveEventsProvider value={options.liveFeed}>
                    <AgentProvider>{children}</AgentProvider>
                  </LiveEventsProvider>
                )}
              </NavProvider>
            </UserRolesProvider>
          </AppFeaturesProvider>
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
  return render(
    <>
      <AgentTrigger {...(options.appearance !== undefined && { appearance: options.appearance })} />
      <AgentLayer
        {...(options.defaultMode !== undefined && { defaultMode: options.defaultMode })}
        {...options.layerProps}
      />
      {options.extra}
    </>,
    { wrapper },
  );
}

/** Opens the drawer via the real trigger click, types `prompt`, and clicks
 *  Send, instead of poking state directly. */
export async function openDrawerAndSend(prompt: string): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId("ai-agent-trigger"));
  const layer = await screen.findByTestId("ai-agent-layer");
  const input = within(layer).getByRole("textbox");
  fireEvent.change(input, { target: { value: prompt } });
  fireEvent.click(within(layer).getByTestId("ai-agent-send"));
  return layer;
}

/** Opens a plan step's disclosure and returns the field list it reveals. */
export async function openStepFields(layer: HTMLElement, toolCallId: string): Promise<HTMLElement> {
  fireEvent.click(await within(layer).findByTestId(`ai-agent-step-details-${toolCallId}`));
  return within(layer).findByTestId(`ai-agent-proposal-fields-${toolCallId}`);
}

export function findPlanCard(layer: HTMLElement, turnId: string): Promise<HTMLElement> {
  return within(layer).findByTestId(`ai-agent-plan-${turnId}`);
}

export async function findChecklist(layer: HTMLElement, turnId: string): Promise<HTMLElement> {
  return within(layer).findByTestId(`ai-agent-checklist-${turnId}`);
}

/** Clicks approve, waits for the write, and returns the checklist that replaces the plan card. */
export async function approveAndSettle(
  layer: HTMLElement,
  turnId: string,
  writeCalls: readonly WriteCall[],
): Promise<HTMLElement> {
  fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-approve-${turnId}`));
  // Settling the write first keeps the DOM poll below from re-serializing
  // the whole drawer on every failed retry.
  await waitFor(() => {
    expect(writeCalls).toHaveLength(1);
  });
  await waitFor(() => {
    expect(within(layer).queryByTestId(`ai-agent-plan-approve-${turnId}`)).toBeNull();
  });
  return within(layer).getByTestId(`ai-agent-checklist-${turnId}`);
}

export function StartNewConversation() {
  const { reset } = useAgentState();
  return <button type="button" data-testid="start-new-conversation" onClick={reset} />;
}

// =============================================================================
// Push-to-talk — jsdom has neither MediaRecorder nor
// navigator.mediaDevices, so both are installed per test and removed again;
// a leaked stub would flip `voice.supported` for every other block here.
// =============================================================================

export type RecorderStub = {
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  readonly mimeType: string;
  start: () => void;
  stop: () => void;
};

let lastRecorder: RecorderStub | null = null;

export function installVoiceStubs(): void {
  lastRecorder = null;
  class MediaRecorderStub implements RecorderStub {
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    readonly mimeType = "audio/webm;codecs=opus";
    constructor() {
      lastRecorder = this;
    }
    start(): void {}
    stop(): void {
      this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])]) });
      this.onstop?.();
    }
  }
  Object.defineProperty(globalThis, "MediaRecorder", {
    value: MediaRecorderStub,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis.navigator, "mediaDevices", {
    value: { getUserMedia: async () => ({ getTracks: () => [] }) },
    configurable: true,
    writable: true,
  });
}

export function removeVoiceStubs(): void {
  lastRecorder = null;
  Reflect.deleteProperty(globalThis, "MediaRecorder");
  Reflect.deleteProperty(globalThis.navigator, "mediaDevices");
}

export const ASSISTANT_TEXT_TURN: AgentTurn = {
  id: "turn-speak-1",
  conversationId: "conv-speak",
  seq: 1,
  role: "assistant",
  kind: "text",
  payload: { kind: "text", text: "Das ist **wichtig**. Bitte lesen." },
};

export function latestRecorder(): RecorderStub | null {
  return lastRecorder;
}

// The window state persists in browser storage, so every test starts from empty storage.
export function resetBrowserStorage(): void {
  window.localStorage.clear();
  window.sessionStorage.clear();
}
