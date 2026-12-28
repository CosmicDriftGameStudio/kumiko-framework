// OpenRouter TranscribeProvider — concrete implementation against
// OpenRouter's `POST /api/v1/audio/transcriptions` contract. Unlike the
// OpenAI-Whisper multipart/form-data contract (openai-compat-transcribe.ts),
// OpenRouter expects a JSON body with base64-encoded audio:
//   { model, input_audio: { data: base64, format } }
// Two separate providers because the wire formats are incompatible, not
// because the extension-point differs.

import {
  egressFetchFor,
  type TranscribeProvider,
  type TranscribeRequest,
  type TranscribeResponse,
  withoutTrailingSlashes,
} from "@cosmicdrift/kumiko-ai-foundation";
import * as z from "zod";
import type { TranscriptionProviderRouting } from "./provider-routing.ts";
import { readErrorBody, readTextCapped } from "./response-cap.ts";

const transcriptionResponseSchema = z.object({ text: z.string() });

export type OpenRouterTranscribeConfig = {
  /** Sent as `Authorization: Bearer <key>`. Required — OpenRouter has no
   *  unauthenticated local mode. */
  readonly apiKey: string;
  /** Non-default base URL (tenant or platform endpoint). Undefined = openrouter.ai. */
  readonly endpoint?: string;
  /** Model id, e.g. "qwen/qwen3-asr-flash-2026-02-10". No default. */
  readonly model: string;
  /** Sent as `HTTP-Referer` — OpenRouter uses it for site rankings. */
  readonly siteUrl?: string;
  /** Sent as `X-OpenRouter-Title` — OpenRouter uses it for site rankings. */
  readonly siteName?: string;
  /** Injectable fetch — defaults to global `fetch`. Lets unit-tests assert
   *  the request shape without a network/server. */
  readonly fetchImpl?: typeof fetch;
  /** Sent as `provider`; the STT endpoint only honours these two fields. */
  readonly providerRouting?: TranscriptionProviderRouting;
  /** Abort the request after this many ms — default 120_000. */
  readonly timeoutMs?: number;
};

const DEFAULT_ENDPOINT = "https://openrouter.ai/api/v1";
const DEFAULT_TIMEOUT_MS = 120_000;
const MIME_TO_FORMAT: Record<string, string> = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/flac": "flac",
};

export function createOpenRouterTranscribeProvider(
  config: OpenRouterTranscribeConfig,
): TranscribeProvider {
  // A tenant/admin-chosen endpoint goes through the SSRF guard; the fixed OpenRouter host needs none.
  const doFetch =
    config.fetchImpl ?? (config.endpoint === undefined ? fetch : egressFetchFor(config.endpoint));

  return {
    id: "openrouter",
    displayName: "OpenRouter Transcription",
    transcribe: async (request: TranscribeRequest): Promise<TranscribeResponse> => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      };
      if (config.siteUrl) headers["HTTP-Referer"] = config.siteUrl;
      if (config.siteName) headers["X-OpenRouter-Title"] = config.siteName;

      const res = await doFetch(
        `${withoutTrailingSlashes(config.endpoint ?? DEFAULT_ENDPOINT)}/audio/transcriptions`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: config.model,
            input_audio: {
              data: Buffer.from(request.audio).toString("base64"),
              format: formatFor(request.mimeType),
            },
            ...(request.language && { language: isoLanguageOf(request.language) }),
            ...(config.providerRouting !== undefined && { provider: config.providerRouting }),
          }),
          signal: AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        },
      );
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
      return { text: response.data.text };
    },
  };
}

function isoLanguageOf(language: string): string {
  return (language.split(/[-_]/)[0] ?? language).toLowerCase();
}

function formatFor(mimeType: string): string {
  // MediaRecorder sends `audio/webm;codecs=opus` — strip params before lookup.
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  // hasOwn: "constructor" etc. would otherwise resolve through the prototype chain.
  const format = Object.hasOwn(MIME_TO_FORMAT, base) ? MIME_TO_FORMAT[base] : undefined;
  if (!format) {
    throw new Error(`openrouter-transcribe: unsupported mimeType "${mimeType}"`);
  }
  return format;
}
