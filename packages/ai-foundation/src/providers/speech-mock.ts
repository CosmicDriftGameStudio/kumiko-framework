// Mock SpeechProvider — deterministic, zero-network, scriptable. Mirror of
// transcribe-mock.ts for the `speechProvider` extension-point.

import type { SpeechProvider, SpeechRequest, SpeechResponse } from "./types.ts";

export type MockSpeechProviderConfig = {
  /** Response used when no scripted response is queued. */
  readonly defaultResponse?: SpeechResponse;
};

/**
 * Mock speech-provider for tests. Returns scripted responses in FIFO order;
 * falls back to a default. Records every request so tests can assert on what
 * was sent (text, voice, format).
 */
export type MockSpeechProvider = SpeechProvider & {
  /** Queue a full response. FIFO. */
  readonly script: (response: SpeechResponse) => void;
  /** Recorded requests, oldest first. Cleared by reset(). */
  readonly requests: readonly SpeechRequest[];
  /** Drain queue + recorded requests. */
  readonly reset: () => void;
};

const DEFAULT_RESPONSE: SpeechResponse = {
  audio: new Uint8Array([0x49, 0x44, 0x33]),
  mimeType: "audio/mpeg",
};

export function createMockSpeechProvider(
  config: MockSpeechProviderConfig = {},
): MockSpeechProvider {
  const fallback = config.defaultResponse ?? DEFAULT_RESPONSE;
  const queue: SpeechResponse[] = [];
  const requests: SpeechRequest[] = [];

  return {
    id: "mock",
    displayName: "Mock Speech Provider",
    speak: async (request) => {
      requests.push(request);
      return queue.shift() ?? fallback;
    },
    script: (response) => {
      queue.push(response);
    },
    get requests() {
      return [...requests];
    },
    reset: () => {
      queue.length = 0;
      requests.length = 0;
    },
  };
}
