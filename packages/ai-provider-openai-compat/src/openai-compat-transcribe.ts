// OpenAI-Compat TranscribeProvider — concrete implementation against the
// OpenAI audio-transcriptions contract (`POST /v1/audio/transcriptions`,
// multipart/form-data). Mirrors ai-provider-openai-compat (chat) but for
// the Voice→Text modality.
//
// **One adapter, many backends** — the same /v1/audio/transcriptions shape
// is spoken by:
//   - api.openai.com            (Whisper, "whisper-1")
//   - Groq                      (whisper-large-v3, OpenAI-compatible)
//   - faster-whisper-server     http://localhost:8000/v1  (local, no key)
//   - LocalAI                   (whisper.cpp / faster-whisper backends)
//   - vLLM                      (Whisper on Apple Silicon / GPU)
// Tenant points `endpoint` at a local server (data stays in-house — DSGVO)
// or a cloud provider. **Ollama is NOT one of these —
// it has no transcription endpoint.**
//
// **API key optional:** local servers need no auth → empty key omits the
// Authorization header. Cloud endpoints 401 with a clear error.
// **No OpenAI SDK** — direct fetch against the documented HTTP contract.

import {
  endpointEgressPolicy,
  type TranscribeProvider,
  type TranscribeRequest,
  type TranscribeResponse,
  withoutTrailingSlashes,
} from "@cosmicdrift/kumiko-ai-foundation";
import { egress } from "@cosmicdrift/kumiko-framework/http";
import * as z from "zod";
import { openOpenAICompatRealtimeTranscribe } from "./openai-compat-realtime-transcribe.ts";
import { readErrorBody, readTextCapped } from "./response-cap.ts";

// language and duration are optional extras some backends omit or send malformed; only text is required.
const transcriptionResponseSchema = z.object({
  text: z.string(),
  language: z.string().optional().catch(undefined),
  duration: z.number().optional().catch(undefined),
});

export type OpenAICompatTranscribeConfig = {
  /** Sent as `Authorization: Bearer <key>`. Empty string → header omitted
   *  (local faster-whisper-server / LocalAI). Cloud endpoints reject empty. */
  readonly apiKey: string;
  /** Model id. No default — varies per backend: OpenAI "whisper-1", Groq
   *  "whisper-large-v3", faster-whisper-server "Systran/faster-whisper-small". */
  readonly model: string;
  /** Base URL — default `https://api.openai.com/v1`. Trailing slash stripped;
   *  `/audio/transcriptions` is appended. e.g. `http://localhost:8000/v1`. */
  readonly endpoint?: string;
  /** Abort the request after this many ms — default 120_000. Long audio is
   *  slow to transcribe, but without a deadline a dead server hangs the
   *  calling job forever. */
  readonly timeoutMs?: number;
  /** Live transcription only: how long opening the realtime connection may take — default 10_000. */
  readonly streamOpenTimeoutMs?: number;
  /** Live transcription only: how long `finish()` waits for the final text — default 30_000. */
  readonly streamFinishTimeoutMs?: number;
};

const DEFAULT_ENDPOINT = "https://api.openai.com/v1";
const DEFAULT_TIMEOUT_MS = 120_000;

export function createOpenAICompatTranscribeProvider(
  config: OpenAICompatTranscribeConfig,
): TranscribeProvider {
  return {
    id: "openai-compat",
    displayName: "OpenAI-compatible Whisper",
    openStream: (options) =>
      openOpenAICompatRealtimeTranscribe(
        {
          apiKey: config.apiKey,
          model: config.model,
          endpoint: config.endpoint ?? DEFAULT_ENDPOINT,
          ...(config.streamOpenTimeoutMs !== undefined && {
            openTimeoutMs: config.streamOpenTimeoutMs,
          }),
          ...(config.streamFinishTimeoutMs !== undefined && {
            finishTimeoutMs: config.streamFinishTimeoutMs,
          }),
        },
        options,
      ),
    transcribe: async (request: TranscribeRequest): Promise<TranscribeResponse> => {
      const form = new FormData();
      form.append(
        "file",
        // @cast-boundary Uint8Array → BlobPart: audio is a normal
        // ArrayBuffer-backed Uint8Array; lib.dom over-narrows BlobPart to
        // exclude SharedArrayBuffer-backed views.
        new Blob([request.audio as BlobPart], { type: request.mimeType }),
        filenameFor(request.mimeType),
      );
      form.append("model", config.model);
      // verbose_json → language + duration when the server reports them.
      // The gpt-4o transcribe models refuse verbose_json; whisper reports language and duration only with it.
      form.append("response_format", config.model.startsWith("gpt-4o") ? "json" : "verbose_json");
      if (request.language) form.append("language", request.language);

      const headers: Record<string, string> = {};
      if (config.apiKey.length > 0) headers["Authorization"] = `Bearer ${config.apiKey}`;

      const target = resolveTranscriptionsUrl(config.endpoint);
      let res: Response;
      try {
        // endpointEgressPolicy(new URL) + egress — wrap so a schemeless tenant
        // endpoint ("localhost:8000") surfaces as a clear request failure
        // instead of a raw TypeError: Invalid URL (chat openai-compat does
        // the same).
        res = await egress(endpointEgressPolicy(target))(target, {
          method: "POST",
          headers,
          body: form,
          signal: AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        });
      } catch (cause) {
        throw new Error(`transcribe (openai-compat): request to ${target} failed`, { cause });
      }
      if (!res.ok) {
        const body = await readErrorBody(res);
        throw new Error(
          `transcribe failed: ${res.status} ${res.statusText} — ${body.slice(0, 300)}`,
        );
      }

      // A 200 with a non-JSON body (proxy error page) must surface as a
      // clear transcribe error, not as a SyntaxError from res.json().
      const rawBody = await readTextCapped(res, "transcribe response");
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        throw new Error(`transcribe response is not JSON — ${rawBody.slice(0, 200)}`);
      }
      const response = transcriptionResponseSchema.safeParse(parsed);
      if (!response.success) {
        throw new Error(
          `transcribe response missing 'text' (got ${JSON.stringify(parsed).slice(0, 200)})`,
        );
      }
      const { text, language, duration } = response.data;
      return {
        text,
        ...(language !== undefined && { language }),
        ...(duration !== undefined && { durationSeconds: duration }),
      };
    },
  };
}

function filenameFor(mimeType: string): string {
  const ext = mimeType.split("/")[1]?.split(";")[0] ?? "bin";
  return `audio.${ext}`;
}

// =============================================================================
// Pure helpers — exported so tests can hit them without HTTP
// =============================================================================

export function resolveTranscriptionsUrl(endpoint: string = DEFAULT_ENDPOINT): string {
  return `${withoutTrailingSlashes(endpoint)}/audio/transcriptions`;
}
