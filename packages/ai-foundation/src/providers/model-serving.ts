import type { AiModality } from "../web.ts";
import type {
  ModelCapabilities,
  SpeechModelCapabilities,
  TranscribeModelCapabilities,
} from "./types.ts";

export type CatalogCapabilities =
  ModelCapabilities | TranscribeModelCapabilities | SpeechModelCapabilities;

/** Qualified name of the query a plugin's model select points `optionsQuery` at. */
export const MODEL_OPTIONS_QUERY = "ai-foundation:query:model-options";

/** Qualified name of the query a connection select points `optionsQuery` at. */
export const CONNECTION_OPTIONS_QUERY = "ai-foundation:query:connection-options";

const AUDIO_MIME_PREFIX = "audio/";

function isTextCapabilities(capabilities: CatalogCapabilities): capabilities is ModelCapabilities {
  return "toolUse" in capabilities;
}

function isSpeechCapabilities(
  capabilities: CatalogCapabilities,
): capabilities is SpeechModelCapabilities {
  return "outputFormats" in capabilities;
}

function isTranscribeCapabilities(
  capabilities: CatalogCapabilities,
): capabilities is TranscribeModelCapabilities {
  return "inputMimeTypes" in capabilities && !isTextCapabilities(capabilities);
}

function acceptsAudio(mimeTypes: readonly string[]): boolean {
  return mimeTypes.some((mimeType) => mimeType.startsWith(AUDIO_MIME_PREFIX));
}

/** Whether a catalog model can do the capability's job. */
export function modelServesModality(
  modality: AiModality,
  capabilities: CatalogCapabilities,
): boolean {
  switch (modality) {
    case "text":
      return isTextCapabilities(capabilities);
    case "transcription":
      return isTranscribeCapabilities(capabilities) && acceptsAudio(capabilities.inputMimeTypes);
    case "speech":
      return isSpeechCapabilities(capabilities) && capabilities.outputFormats.length > 0;
  }
}
