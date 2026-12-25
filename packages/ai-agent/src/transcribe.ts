// ai-agent:write:transcribe — audio blob in, text out, via the tenant's
// `transcribeProvider` from ai-foundation.
//
// Deliberately stateless: no turn is persisted and the audio is never
// written anywhere. The transcript goes back to the caller, who decides
// whether it ever becomes a prompt. By default push-to-talk never auto-sends;
// the only exception is the caller's own opt-in user config
// `sendAfterDictation`, enforced in the web layer, never here.

import {
  AiFoundationReasons,
  createTranscribeProviderForTenant,
  type TranscribeProvider,
} from "@cosmicdrift/kumiko-ai-foundation";
import { withAiRun } from "@cosmicdrift/kumiko-ai-foundation/ai-calls";
import { CapExceededError } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { defineWriteHandler, type WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { type CallerAccess, TRANSCRIBE_LANGUAGE_PATTERN, TRANSCRIBE_QN } from "./constants.ts";
import { AGENT_REASONS } from "./types.ts";

// Base64 inflates by 4/3 and the framework rejects request bodies over 1 MiB
// (DEFAULT_MAX_REQUEST_BYTES) before the handler runs — stay below it so an
// oversized clip fails as a validation error, not an opaque 413.
export const MAX_AUDIO_BASE64_CHARS = 700_000;

const ALLOWED_AUDIO_TYPES: readonly string[] = [
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/flac",
];

// MediaRecorder reports codecs as a parameter ("audio/webm;codecs=opus") —
// allowlist the base type, hand the full string to the provider. The whole
// string is shape-checked (no CR/LF) because a provider may place it into a
// Content-Type or multipart part header.
const AUDIO_MIME_PARAMETER = String.raw`[a-z0-9-]+=[a-z0-9.,"\- ]+`;
// A value may end in spaces, so after one only a tab may open the gap before the next ";". That
// keeps the match unambiguous and its time linear in the input.
const AUDIO_MIME_TYPE_SHAPE = new RegExp(
  String.raw`^[a-z0-9.+/-]+(?:[ \t]*;[ \t]*${AUDIO_MIME_PARAMETER}(?:(?:\t[ \t]*)?;[ \t]*${AUDIO_MIME_PARAMETER})*)?$`,
  "i",
);

const MAX_AUDIO_MIME_TYPE_CHARS = 120;

export const audioMimeTypeSchema = z
  .string()
  .min(1)
  .max(MAX_AUDIO_MIME_TYPE_CHARS)
  .refine(
    (value) =>
      // A refinement also runs on a string that failed `max`.
      value.length <= MAX_AUDIO_MIME_TYPE_CHARS &&
      AUDIO_MIME_TYPE_SHAPE.test(value) &&
      ALLOWED_AUDIO_TYPES.includes(value.split(";")[0]?.trim().toLowerCase() ?? ""),
    { message: "unsupported audio mime type" },
  );

const transcribeSchema = z.object({
  audio: z.string().min(1).max(MAX_AUDIO_BASE64_CHARS),
  mimeType: audioMimeTypeSchema,
  language: z.string().regex(TRANSCRIBE_LANGUAGE_PATTERN).optional(),
});

export type TranscribeResult = { readonly text: string; readonly language?: string };

function isUnsupportedInputFormat(err: unknown): boolean {
  if (!(err instanceof UnprocessableError)) return false;
  const { details } = err;
  return (
    typeof details === "object" &&
    details !== null &&
    "reason" in details &&
    details.reason === AiFoundationReasons.inputMimeTypeNotSupported
  );
}

function decodeBase64Audio(audio: string): Uint8Array | undefined {
  try {
    const binary = atob(audio);
    if (binary.length === 0) return undefined;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return undefined;
  }
}

export function buildTranscribeHandler(callerAccess: CallerAccess) {
  return defineWriteHandler({
    name: "transcribe",
    schema: transcribeSchema,
    ...callerAccess,
    // Triggered by push-to-talk in the UI, not by the agent's own tool loop.
    agent: { expose: false },
    rateLimit: { per: "user", limit: 20, windowSeconds: 60 },
    handler: async (event, ctx): Promise<WriteResult<TranscribeResult>> => {
      const payload = event.payload;
      const tenantId = event.user.tenantId;

      const bytes = decodeBase64Audio(payload.audio);
      if (!bytes) return failUnprocessable(AGENT_REASONS.transcribeFailed);

      let provider: TranscribeProvider;
      try {
        provider = await createTranscribeProviderForTenant(ctx, tenantId, TRANSCRIBE_QN);
      } catch (err) {
        // A tenant gap (provider unselected or its own config/secret missing)
        // is an UnconfiguredError the tenant admin can fix — a missing plugin
        // registration or an unmounted ctx.config is a deployment fault and
        // keeps its own loud error.
        if (err instanceof UnprocessableError) {
          return failUnprocessable(AGENT_REASONS.transcribeUnavailable);
        }
        throw err;
      }

      let text: string;
      let language: string | undefined;
      try {
        const response = await withAiRun(() =>
          provider.transcribe({
            audio: bytes,
            mimeType: payload.mimeType,
            ...(payload.language ? { language: payload.language } : {}),
          }),
        );
        text = response.text;
        language = response.language;
      } catch (err) {
        // The seconds budget is enforced inside the provider's transcribe(); its 429 must reach the client.
        if (err instanceof CapExceededError) throw err;
        if (isUnsupportedInputFormat(err)) {
          return failUnprocessable(AGENT_REASONS.transcribeFormatUnsupported);
        }
        // The provider's message can echo the request — never relay it.
        return failUnprocessable(AGENT_REASONS.transcribeFailed);
      }

      return { isSuccess: true, data: { text, ...(language ? { language } : {}) } };
    },
  });
}
