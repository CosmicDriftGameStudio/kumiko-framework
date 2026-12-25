// Maps a model-listing record to the capability shapes ai-foundation reads. A field the record does
// not carry keeps the cautious unprofiled value.

import {
  BINARY_DOCUMENT_MIME_TYPES,
  type CatalogModelRecord,
  type ModelCapabilities,
  type TranscribeModelCapabilities,
} from "@cosmicdrift/kumiko-ai-foundation";
import { type ModelProfile, UNPROFILED_MODEL_PROFILE } from "./model-profile.ts";

const fallback: ModelCapabilities = UNPROFILED_MODEL_PROFILE.capabilities;

// The formats openrouter-transcribe.ts maps to an `input_audio.format`.
export const OPENROUTER_TRANSCRIBE_CAPABILITIES: TranscribeModelCapabilities = {
  inputMimeTypes: [
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/mpeg",
    "audio/mp3",
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
    "audio/m4a",
    "audio/flac",
  ],
  streaming: false,
};

export function textProfileOfRecord(model: CatalogModelRecord): ModelProfile {
  const parameters = model.supportedParameters;
  const supports = (parameter: string, unknown: boolean) =>
    parameters === undefined ? unknown : parameters.includes(parameter);
  const reasoningApi = parameters?.includes("reasoning_effort") ?? false;
  const maxOutputTokens = model.maxCompletionTokens ?? fallback.maxOutputTokens;
  return {
    reasoningApi,
    capabilities: {
      efforts: reasoningApi ? ["low", "medium", "high"] : [],
      maxOutputTokens,
      maxNonStreamingOutputTokens: maxOutputTokens,
      ...(model.contextLength !== undefined && { contextWindowTokens: model.contextLength }),
      // The chat client sends images and PDFs; a type the model does not list is rejected before the call.
      inputMimeTypes: [
        ...(model.inputModalities === undefined || model.inputModalities.includes("image")
          ? fallback.inputMimeTypes
          : []),
        ...(model.inputModalities?.includes("file") ? BINARY_DOCUMENT_MIME_TYPES : []),
      ],
      toolUse: supports("tools", fallback.toolUse),
      forcedToolChoice: supports("tool_choice", fallback.forcedToolChoice),
      streaming: true,
    },
  };
}

/** A model that lists "transcription" among its outputs is transcribed through OpenRouter's JSON+base64 body. */
export function isJsonBodyTranscriber(model: CatalogModelRecord | undefined): boolean {
  return model?.outputModalities?.includes("transcription") === true;
}

export function producesText(model: CatalogModelRecord): boolean {
  return model.outputModalities?.includes("text") ?? true;
}

export function producesAudio(
  model: CatalogModelRecord,
  kind: "transcription" | "speech",
): boolean {
  return model.outputModalities?.includes(kind) === true;
}
