// OpenAI-Compat SpeechProvider against the OpenAI audio-speech contract
// (`POST /v1/audio/speech`, JSON in, audio bytes out). Spoken by api.openai.com
// and local servers such as Kokoro-FastAPI or openedai-speech (Piper). Ollama
// has no speech endpoint.
//
// API key optional: local servers need no auth → empty key omits the
// Authorization header. No OpenAI SDK — direct fetch against the HTTP contract.

import {
  endpointEgressPolicy,
  type SpeechAudioFormat,
  type SpeechProvider,
  type SpeechRequest,
  type SpeechResponse,
  withoutTrailingSlashes,
} from "@cosmicdrift/kumiko-ai-foundation";
import { egress } from "@cosmicdrift/kumiko-framework/http";

export type OpenAICompatSpeechConfig = {
  /** Sent as `Authorization: Bearer <key>`. Empty string → header omitted (local servers). */
  readonly apiKey: string;
  /** Model id. No cross-backend default: OpenAI "tts-1", Kokoro "kokoro". */
  readonly model: string;
  /** Voice used when a request names none. */
  readonly voice: string;
  /** Base URL including the version segment — default `https://api.openai.com/v1`.
   *  Trailing slash stripped; `/audio/speech` is appended. */
  readonly endpoint?: string;
  /** Abort the request after this many ms — default 60_000. */
  readonly timeoutMs?: number;
};

const DEFAULT_ENDPOINT = "https://api.openai.com/v1";
const DEFAULT_TIMEOUT_MS = 60_000;
// 1000 chars of speech is far below 1 MB of mp3; the cap bounds memory when a
// tenant-configured endpoint streams an endless body (base64 adds another 1.33x).
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const DEFAULT_FORMAT: SpeechAudioFormat = "mp3";

const MIME_TYPE_BY_FORMAT: Record<SpeechAudioFormat, string> = {
  mp3: "audio/mpeg",
  opus: "audio/ogg",
  aac: "audio/aac",
  flac: "audio/flac",
  wav: "audio/wav",
};

export function createOpenAICompatSpeechProvider(config: OpenAICompatSpeechConfig): SpeechProvider {
  return {
    id: "openai-compat",
    displayName: "OpenAI-compatible speech",
    speak: async (request: SpeechRequest): Promise<SpeechResponse> => {
      const format = request.format ?? DEFAULT_FORMAT;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (config.apiKey.length > 0) headers["Authorization"] = `Bearer ${config.apiKey}`;

      const target = resolveSpeechUrl(config.endpoint);
      let res: Response;
      try {
        // Wrapped so a schemeless tenant endpoint ("localhost:8000") surfaces as a
        // clear request failure instead of a raw TypeError: Invalid URL.
        res = await egress(endpointEgressPolicy(target))(target, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: config.model,
            input: request.text,
            voice: request.voice ?? config.voice,
            response_format: format,
          }),
          signal: AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        });
      } catch (cause) {
        throw new Error(`speech (openai-compat): request to ${target} failed`, { cause });
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`speech failed: ${res.status} ${res.statusText} — ${body.slice(0, 300)}`);
      }

      // A 200 with an HTML error page from a proxy must not be played as audio.
      const contentType = res.headers.get("content-type") ?? "";
      if (contentType !== "" && !contentType.toLowerCase().startsWith("audio/")) {
        throw new Error(`speech response is not audio (content-type ${contentType.slice(0, 80)})`);
      }
      const audio = await readBodyCapped(res, MAX_AUDIO_BYTES);
      if (audio.length === 0) throw new Error("speech response is empty");
      return { audio, mimeType: contentType !== "" ? contentType : MIME_TYPE_BY_FORMAT[format] };
    },
  };
}

export function resolveSpeechUrl(endpoint: string = DEFAULT_ENDPOINT): string {
  return `${withoutTrailingSlashes(endpoint)}/audio/speech`;
}

async function readBodyCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const tooLarge = () => new Error(`speech response exceeds ${maxBytes} bytes`);
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
