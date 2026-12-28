// A tenant-declared description of one model behind the tenant's
// OpenAI-compatible endpoint. The endpoint decides which models exist, so the
// limits and features ai-foundation clamps against come from the tenant, not
// from a table shipped with the plugin.

import type { AiProviderContext } from "@cosmicdrift/kumiko-ai-foundation";
import {
  AI_EFFORTS,
  AI_MODALITIES,
  type AiEffort,
  type AiModality,
  BINARY_DOCUMENT_MIME_TYPES,
  IMAGE_INPUT_MIME_TYPES,
  isAiEffort,
  MAX_MODEL_SETTINGS_OUTPUT_TOKENS,
  type ModelCapabilities,
  type ModelScope,
  SPEECH_AUDIO_FORMATS,
  type SpeechAudioFormat,
  type SpeechModelCapabilities,
  type TranscribeModelCapabilities,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  entityTableFromRegistry,
  type SchemaTable,
  selectMany,
  sql,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createBooleanField,
  createEntity,
  createMultiSelectField,
  createNumberField,
  createSelectField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";

export const MODEL_PROFILE_ENTITY_NAME = "model-profile";
export const MAX_PROFILE_OUTPUT_TOKENS = MAX_MODEL_SETTINGS_OUTPUT_TOKENS;

// What the MediaRecorder clients send; the endpoint decides what it accepts.
export const TRANSCRIBE_AUDIO_MIME_TYPES = [
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/flac",
] as const;
export type TranscribeAudioMimeType = (typeof TRANSCRIBE_AUDIO_MIME_TYPES)[number];

const DEFAULT_PROFILE_OUTPUT_TOKENS = 16000;

// mapMessage sends images and PDFs; a stored text entry (older rows) is not offered as a supported attachment.
export const PROFILE_INPUT_MIME_TYPES = [
  ...IMAGE_INPUT_MIME_TYPES,
  ...BINARY_DOCUMENT_MIME_TYPES,
] as const;

export const modelProfileEntity = createEntity({
  name: "model-profile",
  description:
    "A tenant-declared description of one model behind the tenant's OpenAI-compatible endpoint, per modality (text, transcription, speech). For text: its output-token limit, supported effort levels, accepted attachment types and whether it takes tool calls, forced tool choice or the reasoning API; ai-foundation clamps requests against these limits. For transcription: the accepted audio formats and whether it streams. For speech: the voices and output formats.",
  table: "ai_openai_compat_model_profiles",
  fields: {
    // Rows and events written before the modality existed carry none: the
    // column default makes them text on the live and the rebuild path alike.
    modality: createSelectField({
      options: AI_MODALITIES,
      required: true,
      default: "text",
      personal: false,
      reason: "technical_reference",
    }),
    model: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    /** The connection this profile belongs to; empty = every OpenAI-compatible connection of the tenant. */
    connectionId: {
      type: "reference",
      entity: "ai-foundation:ai-connection",
      labelField: "name",
      personal: false,
      reason: "technical_reference",
    },
    efforts: createMultiSelectField({
      options: AI_EFFORTS,
      personal: false,
      reason: "technical_reference",
    }),
    maxOutputTokens: createNumberField({
      required: true,
      integer: true,
      min: 1,
      max: MAX_PROFILE_OUTPUT_TOKENS,
      default: DEFAULT_PROFILE_OUTPUT_TOKENS,
    }),
    inputMimeTypes: createMultiSelectField({
      options: PROFILE_INPUT_MIME_TYPES,
      personal: false,
      reason: "technical_reference",
    }),
    toolUse: createBooleanField({ required: true, default: true }),
    forcedToolChoice: createBooleanField({ required: true, default: true }),
    /** true: the model takes `max_completion_tokens` + `reasoning_effort`; false: `max_tokens` only. */
    reasoningApi: createBooleanField({ required: true }),
    /** Transcription: the audio formats the model accepts. */
    audioInputMimeTypes: createMultiSelectField({
      options: TRANSCRIBE_AUDIO_MIME_TYPES,
      personal: false,
      reason: "technical_reference",
    }),
    /** Transcription: whether the model can transcribe a live stream. */
    streaming: createBooleanField({ required: true }),
    /** Speech: voice names, comma separated (the endpoint offers no list). */
    voices: createTextField({
      default: "",
      personal: false,
      reason: "technical_reference",
    }),
    /** Speech: the audio formats the model can produce. */
    outputFormats: createMultiSelectField({
      options: SPEECH_AUDIO_FORMATS,
      personal: false,
      reason: "technical_reference",
    }),
  },
  // The same model id may be profiled once per modality: its capabilities differ per modality.
  // Two partial indexes because NULL connection ids never collide in a plain unique index.
  indexes: [
    {
      columns: ["tenantId", "modality", "model", "connectionId"],
      unique: true,
      name: "ai_openai_compat_model_profiles_connection_model_uniq",
      where: sql`"connection_id" IS NOT NULL`,
    },
    {
      columns: ["tenantId", "modality", "model"],
      unique: true,
      name: "ai_openai_compat_model_profiles_tenant_wide_model_uniq",
      where: sql`"connection_id" IS NULL`,
    },
  ],
});

export type ModelProfile = {
  readonly capabilities: ModelCapabilities;
  readonly reasoningApi: boolean;
};

type ModelProfileRow = {
  readonly modality: AiModality;
  readonly model: string;
  readonly connectionId: string | null;
  readonly efforts: readonly string[] | null;
  readonly maxOutputTokens: number;
  readonly inputMimeTypes: readonly string[] | null;
  readonly toolUse: boolean;
  readonly forcedToolChoice: boolean;
  readonly reasoningApi: boolean;
  readonly audioInputMimeTypes: readonly string[] | null;
  readonly streaming: boolean;
  readonly voices: string | null;
  readonly outputFormats: readonly string[] | null;
};

type ProfileInputMimeType = (typeof PROFILE_INPUT_MIME_TYPES)[number];
const isProfileInputMimeType = (value: string): value is ProfileInputMimeType =>
  PROFILE_INPUT_MIME_TYPES.some((mimeType) => mimeType === value);

// The endpoint is unknown, so an unprofiled default model is assumed to be a
// plain chat-completions model.
export const UNPROFILED_MODEL_PROFILE: ModelProfile = {
  capabilities: {
    efforts: [],
    maxOutputTokens: 16000,
    maxNonStreamingOutputTokens: 16000,
    inputMimeTypes: IMAGE_INPUT_MIME_TYPES,
    toolUse: true,
    forcedToolChoice: true,
    streaming: true,
  },
  reasoningApi: false,
};

const isTranscribeAudioMimeType = (value: string): value is TranscribeAudioMimeType =>
  TRANSCRIBE_AUDIO_MIME_TYPES.some((mimeType) => mimeType === value);

const isSpeechAudioFormat = (value: string): value is SpeechAudioFormat =>
  SPEECH_AUDIO_FORMATS.some((format) => format === value);

// Without a profile the configured model is assumed to take what the clients send.
export const UNPROFILED_TRANSCRIBE_CAPABILITIES: TranscribeModelCapabilities = {
  inputMimeTypes: TRANSCRIBE_AUDIO_MIME_TYPES,
  streaming: false,
};

// Voice names are backend-specific and the endpoint has no list, so none is offered.
export const UNPROFILED_SPEECH_CAPABILITIES: SpeechModelCapabilities = {
  voices: [],
  outputFormats: SPEECH_AUDIO_FORMATS,
};

function profileFromRow(row: ModelProfileRow): ModelProfile {
  return {
    capabilities: {
      efforts: (row.efforts ?? []).filter((effort): effort is AiEffort => isAiEffort(effort)),
      maxOutputTokens: row.maxOutputTokens,
      maxNonStreamingOutputTokens: row.maxOutputTokens,
      inputMimeTypes: (row.inputMimeTypes ?? []).filter(isProfileInputMimeType),
      toolUse: row.toolUse,
      forcedToolChoice: row.forcedToolChoice,
      streaming: true,
    },
    reasoningApi: row.reasoningApi,
  };
}

export function profileTable(ctx: Pick<ProfileReadCtx, "registry">): SchemaTable {
  if (!ctx.registry) {
    throw new Error(
      "ai-provider-openai-compat: ctx.registry is missing — required to read model profiles",
    );
  }
  return entityTableFromRegistry(ctx.registry, MODEL_PROFILE_ENTITY_NAME, modelProfileEntity);
}

function transcribeCapabilitiesFromRow(row: ModelProfileRow): TranscribeModelCapabilities {
  return {
    inputMimeTypes: (row.audioInputMimeTypes ?? []).filter(isTranscribeAudioMimeType),
    streaming: row.streaming,
  };
}

function speechCapabilitiesFromRow(row: ModelProfileRow): SpeechModelCapabilities {
  return {
    voices: (row.voices ?? "")
      .split(",")
      .map((voice) => voice.trim())
      .filter((voice) => voice !== ""),
    outputFormats: (row.outputFormats ?? []).filter(isSpeechAudioFormat),
  };
}

type ProfileReadCtx = Pick<AiProviderContext, "db" | "registry">;

const PLATFORM_CONNECTION_PREFIX = "platform:";

// Every read names its modality: a profile of one modality never answers for another.
// A profile with a connection applies to that connection only; one without applies to all of the
// tenant's own connections, never to a platform one (its models are the provider listing and the allow-list).
function profilesOf(
  rows: readonly ModelProfileRow[],
  connectionId: string,
): readonly ModelProfileRow[] {
  const tenantWideApplies = !connectionId.startsWith(PLATFORM_CONNECTION_PREFIX);
  const applicable = rows.filter(
    (row) => row.connectionId === connectionId || (row.connectionId === null && tenantWideApplies),
  );
  // The connection's own profile wins over the tenant-wide one for the same model.
  const own = new Set(
    applicable.filter((row) => row.connectionId === connectionId).map((row) => row.model),
  );
  return applicable.filter((row) => row.connectionId === connectionId || !own.has(row.model));
}

async function readProfileRows(
  ctx: ProfileReadCtx,
  scope: ModelScope,
  modality: AiModality,
): Promise<readonly ModelProfileRow[]> {
  const rows = await selectMany<ModelProfileRow>(ctx.db, profileTable(ctx), {
    tenantId: scope.tenantId,
    modality,
  });
  return profilesOf(rows, scope.connectionId);
}

export async function readModelProfiles(
  ctx: ProfileReadCtx,
  scope: ModelScope,
): Promise<ReadonlyMap<string, ModelProfile>> {
  const rows = await readProfileRows(ctx, scope, "text");
  return new Map(rows.map((row) => [row.model, profileFromRow(row)]));
}

export async function readModelProfile(
  ctx: ProfileReadCtx,
  scope: ModelScope,
  model: string,
): Promise<ModelProfile | undefined> {
  return (await readModelProfiles(ctx, scope)).get(model);
}

export async function readTranscribeProfiles(
  ctx: ProfileReadCtx,
  scope: ModelScope,
): Promise<ReadonlyMap<string, TranscribeModelCapabilities>> {
  const rows = await readProfileRows(ctx, scope, "transcription");
  return new Map(rows.map((row) => [row.model, transcribeCapabilitiesFromRow(row)]));
}

export async function readSpeechProfiles(
  ctx: ProfileReadCtx,
  scope: ModelScope,
): Promise<ReadonlyMap<string, SpeechModelCapabilities>> {
  const rows = await readProfileRows(ctx, scope, "speech");
  return new Map(rows.map((row) => [row.model, speechCapabilitiesFromRow(row)]));
}
