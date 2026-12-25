// Mock TranscribeProvider — deterministic, zero-network, scriptable. Mirror
// of mock.ts (LLMProvider) for the `transcribeProvider` extension-point.
// Used by consumer-feature unit-tests (for example a voice handler) so they exercise
// the provider-agnostic transcribe contract without a real STT backend.

import type {
  TranscribeProvider,
  TranscribeRequest,
  TranscribeResponse,
  TranscribeStreamOptions,
  TranscribeStreamProvider,
  TranscribeStreamSession,
} from "./types.ts";

export type MockTranscribeProviderConfig = {
  /** Response used when no scripted response is queued. */
  readonly defaultResponse?: TranscribeResponse;
};

/**
 * Mock transcribe-provider for tests. Returns scripted responses in FIFO
 * order; falls back to a default. Records every request so tests can assert
 * on what was sent (audio length, mimeType, language hint).
 *
 *   const stt = createMockTranscribeProvider();
 *   stt.scriptText("die heizung ist kaputt");
 *   await stt.transcribe({ audio, mimeType: "audio/webm" });
 *   stt.requests[0];  // inspect what was sent
 */
export type MockTranscribeProvider = TranscribeProvider &
  TranscribeStreamProvider & {
    /** Queue a full response (text + optional language/duration). FIFO. */
    readonly script: (response: TranscribeResponse) => void;
    /** Convenience: queue a text-only response. */
    readonly scriptText: (text: string) => void;
    /** Recorded requests, oldest first. Cleared by reset(). */
    readonly requests: readonly TranscribeRequest[];
    /**
     * Queue the behaviour of the next `openStream` session. FIFO; without a queued script a
     * session emits no partials and finishes with the default response. `partials` are the
     * full text so far, emitted one per `appendAudio`.
     */
    readonly scriptStream: (script: MockStreamScript) => void;
    /** One entry per opened stream session, oldest first. */
    readonly streamSessions: readonly MockStreamSession[];
    /** Drain queues + recorded requests and sessions. */
    readonly reset: () => void;
  };

export type MockStreamScript = {
  readonly partials: readonly string[];
  readonly final: TranscribeResponse;
};

export type MockStreamSession = {
  readonly appendedBytes: number;
  readonly finished: boolean;
  readonly closed: boolean;
};

const DEFAULT_RESPONSE: TranscribeResponse = {
  text: "(mock transcription — script() to override)",
};

export function createMockTranscribeProvider(
  config: MockTranscribeProviderConfig = {},
): MockTranscribeProvider {
  const fallback = config.defaultResponse ?? DEFAULT_RESPONSE;
  const queue: TranscribeResponse[] = [];
  const requests: TranscribeRequest[] = [];
  const streamScripts: MockStreamScript[] = [];
  const streamSessions: { appendedBytes: number; finished: boolean; closed: boolean }[] = [];

  function openStream(options: TranscribeStreamOptions): Promise<TranscribeStreamSession> {
    if (options.signal.aborted) return Promise.reject(new Error("mock stream: aborted"));
    const script = streamScripts.shift();
    const pendingPartials = [...(script?.partials ?? [])];
    const session = { appendedBytes: 0, finished: false, closed: false };
    streamSessions.push(session);
    const close = (): void => {
      session.closed = true;
    };
    options.signal.addEventListener("abort", close, { once: true });
    return Promise.resolve({
      appendAudio: (pcm16) => {
        session.appendedBytes += pcm16.length;
        const partial = pendingPartials.shift();
        if (partial !== undefined) options.onPartial(partial);
      },
      finish: async () => {
        session.finished = true;
        return script?.final ?? fallback;
      },
      close,
    });
  }

  return {
    id: "mock",
    displayName: "Mock Transcribe Provider",
    transcribe: async (request) => {
      requests.push(request);
      return queue.shift() ?? fallback;
    },
    openStream,
    scriptStream: (script) => {
      streamScripts.push(script);
    },
    get streamSessions() {
      return streamSessions.map((session) => ({ ...session }));
    },
    script: (response) => {
      queue.push(response);
    },
    scriptText: (text) => {
      queue.push({ text });
    },
    get requests() {
      // Clone — keep the readonly contract honest at runtime (see mock.ts).
      return [...requests];
    },
    reset: () => {
      queue.length = 0;
      requests.length = 0;
      streamScripts.length = 0;
      streamSessions.length = 0;
    },
  };
}
