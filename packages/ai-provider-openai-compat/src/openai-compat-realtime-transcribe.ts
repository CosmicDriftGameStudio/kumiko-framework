// Live transcription over the OpenAI Realtime API in transcription mode
// (`wss://.../v1/realtime?intent=transcription`). Only OpenAI's own event protocol is
// implemented: servers that expose the batch `/audio/transcriptions` route do not necessarily
// speak it, and vLLM (other event names, 16 kHz) is not compatible.

import {
  openEndpointWebSocket,
  TRANSCRIBE_STREAM_SAMPLE_RATE,
  type TranscribeResponse,
  type TranscribeStreamOptions,
  type TranscribeStreamSession,
  withoutTrailingSlashes,
} from "@cosmicdrift/kumiko-ai-foundation";
import * as z from "zod";

export const REALTIME_OPEN_TIMEOUT_MS = 10_000;
export const REALTIME_FINISH_TIMEOUT_MS = 30_000;

export type OpenAICompatRealtimeConfig = {
  readonly apiKey: string;
  readonly model: string;
  readonly endpoint: string;
  readonly openTimeoutMs?: number;
  readonly finishTimeoutMs?: number;
};

const DELTA = "conversation.item.input_audio_transcription.delta";
const COMPLETED = "conversation.item.input_audio_transcription.completed";
const FAILED = "conversation.item.input_audio_transcription.failed";

const upstreamErrorSchema = z.object({
  error: z.object({ code: z.string().optional() }).optional(),
});

const serverEventSchema = z.union([
  z.object({ type: z.literal(DELTA), item_id: z.string(), delta: z.string().optional() }),
  z.object({
    type: z.literal(COMPLETED),
    item_id: z.string(),
    transcript: z.string(),
    usage: z.object({ type: z.string(), seconds: z.number().optional() }).optional(),
    languages: z.array(z.object({ code: z.string() })).optional(),
  }),
  z.object({ type: z.literal(FAILED) }).extend(upstreamErrorSchema.shape),
  z.object({ type: z.literal("error") }).extend(upstreamErrorSchema.shape),
  z.object({ type: z.string() }),
]);

type ServerEvent = z.infer<typeof serverEventSchema>;

function parseServerEvent(data: string): ServerEvent | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    // skip: a non-JSON frame carries nothing to act on
    return undefined;
  }
  const parsed = serverEventSchema.safeParse(raw);
  // skip: a frame that is not a known event carries nothing to act on
  return parsed.success ? parsed.data : undefined;
}

// The code is upstream-controlled and ends up in logs: keep it to a plain identifier.
const SAFE_CODE = /^[A-Za-z0-9_.-]{1,64}$/;

export function resolveRealtimeUrl(endpoint: string): string {
  const url = new URL(`${withoutTrailingSlashes(endpoint)}/realtime`);
  url.protocol =
    url.protocol === "https:" ? "wss:" : url.protocol === "http:" ? "ws:" : url.protocol;
  url.searchParams.set("intent", "transcription");
  return url.href;
}

function upstreamError(code: string | undefined): Error {
  const suffix = code !== undefined && SAFE_CODE.test(code) ? ` (${code})` : "";
  return new Error(`transcribe stream (openai-compat): the upstream reported an error${suffix}`);
}

export async function openOpenAICompatRealtimeTranscribe(
  config: OpenAICompatRealtimeConfig,
  options: TranscribeStreamOptions,
): Promise<TranscribeStreamSession> {
  const openSignal = AbortSignal.any([
    options.signal,
    AbortSignal.timeout(config.openTimeoutMs ?? REALTIME_OPEN_TIMEOUT_MS),
  ]);
  let socket: WebSocket;
  try {
    socket = await openEndpointWebSocket(resolveRealtimeUrl(config.endpoint), {
      headers: config.apiKey.length > 0 ? { Authorization: `Bearer ${config.apiKey}` } : {},
      signal: openSignal,
    });
  } catch (cause) {
    throw new Error("transcribe stream (openai-compat): could not open the realtime connection", {
      cause,
    });
  }

  const itemOrder: string[] = [];
  const itemText = new Map<string, string>();
  let appendedAudio = false;
  let closed = false;
  let pending:
    | {
        readonly promise: Promise<TranscribeResponse>;
        readonly settle: (result: TranscribeResponse | Error) => void;
      }
    | undefined;
  let finishTimer: ReturnType<typeof setTimeout> | undefined;

  const failPending = (error: Error) => pending?.settle(error);

  const close = () => {
    // skip: already closed
    if (closed) return;
    closed = true;
    clearTimeout(finishTimer);
    socket.close();
    failPending(new Error("transcribe stream (openai-compat): the session was closed"));
  };

  const send = (event: Readonly<Record<string, unknown>>) => socket.send(JSON.stringify(event));

  const reportUpstreamError = (code: string | undefined) => {
    const error = upstreamError(code);
    if (pending) failPending(error);
    else if (!closed) options.onError(error);
  };

  const applyDelta = (event: ServerEvent) => {
    // skip: delta without item or text
    if (!("item_id" in event) || !("delta" in event) || event.delta === undefined) return;
    if (!itemText.has(event.item_id)) itemOrder.push(event.item_id);
    itemText.set(event.item_id, (itemText.get(event.item_id) ?? "") + event.delta);
    options.onPartial(itemOrder.map((id) => itemText.get(id) ?? "").join(""));
  };

  const settleWithTranscript = (event: ServerEvent) => {
    // skip: completed without a transcript
    if (!("transcript" in event)) return;
    const language = event.languages?.[0]?.code;
    pending?.settle({
      text: event.transcript.trim(),
      ...(language !== undefined && { language }),
      ...(event.usage?.type === "duration" &&
        event.usage.seconds !== undefined && { durationSeconds: event.usage.seconds }),
    });
  };

  const handleServerEvent = (event: ServerEvent) => {
    switch (event.type) {
      case DELTA:
        applyDelta(event);
        return;
      case COMPLETED:
        settleWithTranscript(event);
        return;
      case FAILED:
      case "error":
        reportUpstreamError("error" in event ? event.error?.code : undefined);
        return;
      default:
        // skip: an event type this session does not use
        return;
    }
  };

  socket.addEventListener("message", (message) => {
    // skip: closed, or a frame type this session does not use
    if (closed || typeof message.data !== "string") return;
    const event = parseServerEvent(message.data);
    if (event !== undefined) handleServerEvent(event);
  });

  socket.addEventListener("close", () => {
    // skip: already closed
    if (closed) return;
    closed = true;
    clearTimeout(finishTimer);
    const error = new Error("transcribe stream (openai-compat): the connection closed early");
    if (pending) failPending(error);
    else options.onError(error);
  });

  options.signal.addEventListener("abort", close, { once: true });
  if (options.signal.aborted) {
    close();
    throw new Error("transcribe stream (openai-compat): aborted before it was configured");
  }

  send({
    type: "session.update",
    session: {
      type: "transcription",
      audio: {
        input: {
          format: { type: "audio/pcm", rate: TRANSCRIBE_STREAM_SAMPLE_RATE },
          transcription: {
            model: config.model,
            ...(options.language !== undefined && { language: options.language }),
          },
          turn_detection: null,
        },
      },
    },
  });

  return {
    appendAudio: (pcm16) => {
      // skip: closed, finishing or an empty chunk: nothing to send
      if (closed || pending || pcm16.length === 0) return;
      appendedAudio = true;
      send({ type: "input_audio_buffer.append", audio: Buffer.from(pcm16).toString("base64") });
    },
    finish: () => {
      if (pending) return pending.promise;
      if (closed) {
        return Promise.reject(
          new Error("transcribe stream (openai-compat): the session is closed"),
        );
      }
      let settle: (result: TranscribeResponse | Error) => void = () => {};
      const promise = new Promise<TranscribeResponse>((resolve, reject) => {
        settle = (result) => {
          clearTimeout(finishTimer);
          if (result instanceof Error) reject(result);
          else resolve(result);
          close();
        };
      });
      pending = { promise, settle };
      if (!appendedAudio) {
        // input_audio_buffer.commit on an empty buffer is an upstream error
        settle({ text: "" });
        return promise;
      }
      finishTimer = setTimeout(
        () => settle(new Error("transcribe stream (openai-compat): finishing timed out")),
        config.finishTimeoutMs ?? REALTIME_FINISH_TIMEOUT_MS,
      );
      send({ type: "input_audio_buffer.commit" });
      return promise;
    },
    close,
  };
}
