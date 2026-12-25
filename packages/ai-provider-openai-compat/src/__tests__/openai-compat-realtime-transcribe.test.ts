// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Against a real WebSocket server on loopback (the endpoint egress scope that connects
// directly), so the wire format is what a client actually sends and receives.

import { afterEach, describe, expect, test } from "bun:test";
import type { TranscribeStreamOptions } from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { resolveRealtimeUrl } from "../openai-compat-realtime-transcribe.ts";
import { createOpenAICompatTranscribeProvider } from "../openai-compat-transcribe.ts";

type ClientEvent = { readonly type: string; readonly [key: string]: unknown };

type FakeUpstream = {
  readonly endpoint: string;
  readonly upgrades: { readonly url: URL; readonly authorization: string | null }[];
  readonly received: ClientEvent[];
  readonly closedSockets: () => number;
  readonly send: (event: Readonly<Record<string, unknown>>) => void;
  readonly onClientEvent: (handler: (event: ClientEvent) => void) => void;
  readonly stop: () => void;
};

const upstreams: FakeUpstream[] = [];

function startUpstream(): FakeUpstream {
  const upgrades: FakeUpstream["upgrades"][number][] = [];
  const received: ClientEvent[] = [];
  let socket: Bun.ServerWebSocket<undefined> | undefined;
  let closed = 0;
  let handler: (event: ClientEvent) => void = () => {};
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, bunServer) {
      upgrades.push({
        url: new URL(request.url),
        authorization: request.headers.get("authorization"),
      });
      return bunServer.upgrade(request)
        ? undefined
        : new Response("upgrade required", { status: 426 });
    },
    websocket: {
      open(ws) {
        socket = ws;
      },
      message(_ws, message) {
        const event = JSON.parse(String(message)) as ClientEvent; // @cast-boundary test peer
        received.push(event);
        handler(event);
      },
      close() {
        closed++;
      },
    },
  });
  const upstream: FakeUpstream = {
    endpoint: `http://127.0.0.1:${server.port}/v1`,
    upgrades,
    received,
    closedSockets: () => closed,
    send: (event) => socket?.send(JSON.stringify(event)),
    onClientEvent: (next) => {
      handler = next;
    },
    stop: () => server.stop(true),
  };
  upstreams.push(upstream);
  return upstream;
}

afterEach(() => {
  for (const upstream of upstreams.splice(0)) upstream.stop();
});

function streamOptions(overrides: Partial<TranscribeStreamOptions> = {}) {
  const partials: string[] = [];
  const errors: Error[] = [];
  const controller = new AbortController();
  const options: TranscribeStreamOptions = {
    signal: controller.signal,
    onPartial: (text) => partials.push(text),
    onError: (error) => errors.push(error),
    ...overrides,
  };
  return { options, partials, errors, controller };
}

function providerFor(
  upstream: FakeUpstream,
  extra: { apiKey?: string; streamFinishTimeoutMs?: number; streamOpenTimeoutMs?: number } = {},
) {
  return createOpenAICompatTranscribeProvider({
    apiKey: "sk-test",
    model: "gpt-4o-transcribe",
    endpoint: upstream.endpoint,
    ...extra,
  });
}

async function until(condition: () => boolean, what: string): Promise<void> {
  await waitFor(
    () => {
      if (!condition()) throw new Error(`condition never held: ${what}`);
    },
    { delays: [5, 10, 25, 50, 100, 250, 500, 1000] },
  );
}

const COMPLETED = "conversation.item.input_audio_transcription.completed";
const DELTA = "conversation.item.input_audio_transcription.delta";
const FAILED = "conversation.item.input_audio_transcription.failed";

useLoopbackEndpointOptIn();

describe("resolveRealtimeUrl", () => {
  test("swaps the scheme, appends /realtime and asks for transcription without a model", () => {
    expect(resolveRealtimeUrl("https://api.openai.com/v1")).toBe(
      "wss://api.openai.com/v1/realtime?intent=transcription",
    );
    expect(resolveRealtimeUrl("http://localhost:8000/v1/")).toBe(
      "ws://localhost:8000/v1/realtime?intent=transcription",
    );
  });
});

describe("openStream", () => {
  test("connects to /v1/realtime?intent=transcription with only the bearer header, then configures the session", async () => {
    const upstream = startUpstream();
    const { options } = streamOptions({ language: "de" });
    const session = await providerFor(upstream).openStream?.(options);
    await until(() => upstream.received.length === 1, "session.update");

    const [upgrade] = upstream.upgrades;
    expect(upgrade?.url.pathname).toBe("/v1/realtime");
    expect(upgrade?.url.search).toBe("?intent=transcription");
    expect(upgrade?.authorization).toBe("Bearer sk-test");
    expect(upstream.received[0]).toEqual({
      type: "session.update",
      session: {
        type: "transcription",
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24_000 },
            transcription: { model: "gpt-4o-transcribe", language: "de" },
            turn_detection: null,
          },
        },
      },
    });
    session?.close();
  });

  test("no api key means no Authorization header, and no language means no language field", async () => {
    const upstream = startUpstream();
    const session = await providerFor(upstream, { apiKey: "" }).openStream?.(
      streamOptions().options,
    );
    await until(() => upstream.received.length === 1, "session.update");
    expect(upstream.upgrades[0]?.authorization).toBeNull();
    expect(JSON.stringify(upstream.received[0])).not.toContain("language");
    session?.close();
  });

  test("appended chunks reach the upstream as base64 of the same bytes", async () => {
    const upstream = startUpstream();
    const session = await providerFor(upstream).openStream?.(streamOptions().options);
    const chunk = Uint8Array.from({ length: 256 }, (_, index) => index);
    session?.appendAudio(chunk);
    await until(() => upstream.received.length === 2, "append");

    const append = upstream.received[1];
    expect(append?.type).toBe("input_audio_buffer.append");
    expect(new Uint8Array(Buffer.from(String(append?.["audio"]), "base64"))).toEqual(chunk);
    session?.close();
  });

  test("finish commits and resolves on the first completed event, trimmed", async () => {
    const upstream = startUpstream();
    upstream.onClientEvent((event) => {
      if (event.type === "input_audio_buffer.commit") {
        upstream.send({
          type: COMPLETED,
          item_id: "item_1",
          transcript: "  die Heizung ist kaputt \n",
          usage: { type: "duration", seconds: 4.5 },
          languages: [{ code: "de" }],
        });
      }
    });
    const session = await providerFor(upstream).openStream?.(streamOptions().options);
    session?.appendAudio(new Uint8Array(480));

    expect(await session?.finish()).toEqual({
      text: "die Heizung ist kaputt",
      language: "de",
      durationSeconds: 4.5,
    });
    expect(upstream.received.map((event) => event.type)).toEqual([
      "session.update",
      "input_audio_buffer.append",
      "input_audio_buffer.commit",
    ]);
    await until(() => upstream.closedSockets() === 1, "socket released after finish");
  });

  test("token usage carries no duration, and a missing languages list no language", async () => {
    const upstream = startUpstream();
    upstream.onClientEvent((event) => {
      if (event.type === "input_audio_buffer.commit") {
        upstream.send({
          type: COMPLETED,
          item_id: "item_1",
          transcript: "hallo",
          usage: { type: "tokens", input_tokens: 10, output_tokens: 2, total_tokens: 12 },
        });
      }
    });
    const session = await providerFor(upstream).openStream?.(streamOptions().options);
    session?.appendAudio(new Uint8Array(480));
    expect(await session?.finish()).toEqual({ text: "hallo" });
  });

  test("finish without any audio resolves empty and never commits", async () => {
    const upstream = startUpstream();
    const session = await providerFor(upstream).openStream?.(streamOptions().options);
    expect(await session?.finish()).toEqual({ text: "" });
    await until(() => upstream.closedSockets() === 1, "socket released");
    expect(upstream.received.map((event) => event.type)).toEqual(["session.update"]);
  });

  test("deltas are aggregated per item and every partial is the full text of all items so far", async () => {
    const upstream = startUpstream();
    const { options, partials } = streamOptions();
    const session = await providerFor(upstream).openStream?.(options);
    session?.appendAudio(new Uint8Array(480));
    await until(() => upstream.received.length === 2, "append");

    upstream.send({ type: DELTA, item_id: "a", delta: "Die " });
    upstream.send({ type: DELTA, item_id: "a", delta: "Heizung" });
    upstream.send({ type: DELTA, item_id: "b", delta: " ist kaputt" });
    upstream.send({ type: DELTA, item_id: "a", delta: " im Keller" });
    await until(() => partials.length === 4, "four partials");

    expect(partials).toEqual([
      "Die ",
      "Die Heizung",
      "Die Heizung ist kaputt",
      "Die Heizung im Keller ist kaputt",
    ]);
    session?.close();
  });

  test("unknown and malformed server events are ignored", async () => {
    const upstream = startUpstream();
    const { options, partials, errors } = streamOptions();
    const session = await providerFor(upstream).openStream?.(options);
    session?.appendAudio(new Uint8Array(480));
    await until(() => upstream.received.length === 2, "append");

    upstream.send({ type: "session.created", session: {} });
    upstream.send({ type: "input_audio_buffer.committed" });
    upstream.send({ nothing: "typed" });
    upstream.send({ type: DELTA, item_id: 7 });
    upstream.send({ type: DELTA, item_id: "a", delta: "ok" });
    await until(() => partials.length === 1, "the one valid delta");

    expect(partials).toEqual(["ok"]);
    expect(errors).toEqual([]);
    session?.close();
  });

  test("a failed event reports a generic error with the code and never the upstream message", async () => {
    const upstream = startUpstream();
    const { options, errors } = streamOptions();
    const session = await providerFor(upstream).openStream?.(options);
    upstream.send({
      type: FAILED,
      item_id: "a",
      error: {
        type: "server_error",
        code: "audio_unintelligible",
        message: "secret-detail sk-leak",
      },
    });
    await until(() => errors.length === 1, "onError");

    expect(errors[0]?.message).toContain("audio_unintelligible");
    expect(errors[0]?.message).not.toContain("secret-detail");
    expect(errors[0]?.message).not.toContain("sk-leak");
    session?.close();
  });

  test("an error event rejects a pending finish, and a hostile code is not echoed", async () => {
    const upstream = startUpstream();
    upstream.onClientEvent((event) => {
      if (event.type === "input_audio_buffer.commit") {
        upstream.send({
          type: "error",
          error: {
            type: "invalid_request_error",
            code: "bad code with spaces\nand lines",
            message: "leaky message",
          },
        });
      }
    });
    const { options, errors } = streamOptions();
    const session = await providerFor(upstream).openStream?.(options);
    session?.appendAudio(new Uint8Array(480));

    const failure = await session?.finish().catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).not.toContain("leaky message"); // @cast-boundary asserted above
    expect((failure as Error).message).not.toContain("spaces");
    expect(errors).toEqual([]);
  });

  test("finish rejects and releases the socket when the final text never arrives", async () => {
    const upstream = startUpstream();
    const session = await providerFor(upstream, { streamFinishTimeoutMs: 50 }).openStream?.(
      streamOptions().options,
    );
    session?.appendAudio(new Uint8Array(480));
    await expect(session?.finish()).rejects.toThrow(/timed out/);
    await until(() => upstream.closedSockets() === 1, "socket released");
  });

  test("an upstream that hangs up during a session is reported through onError", async () => {
    const upstream = startUpstream();
    const { options, errors } = streamOptions();
    const session = await providerFor(upstream).openStream?.(options);
    upstream.stop();
    await until(() => errors.length === 1, "onError after hang-up");
    expect(errors).toHaveLength(1);
    session?.close();
  });

  test("close is idempotent and releases the socket", async () => {
    const upstream = startUpstream();
    const session = await providerFor(upstream).openStream?.(streamOptions().options);
    session?.close();
    session?.close();
    await until(() => upstream.closedSockets() === 1, "socket released");
    await expect(session?.finish()).rejects.toThrow(/closed/);
  });

  test("aborting the signal closes the session and fails a pending finish", async () => {
    const upstream = startUpstream();
    const { options, controller } = streamOptions();
    const session = await providerFor(upstream).openStream?.(options);
    session?.appendAudio(new Uint8Array(480));
    const finishing = session?.finish();
    controller.abort();
    await expect(finishing).rejects.toThrow(/closed/);
    await until(() => upstream.closedSockets() === 1, "socket released");
  });

  test("a signal that is already aborted rejects without leaving a connection behind", async () => {
    const upstream = startUpstream();
    const { options, controller } = streamOptions();
    controller.abort();
    await expect(providerFor(upstream).openStream?.(options)).rejects.toThrow(
      /realtime connection/,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(upstream.received).toEqual([]);
  });

  test("an unreachable upstream rejects with a clean error", async () => {
    const upstream = startUpstream();
    const provider = providerFor(upstream);
    upstream.stop();
    await expect(provider.openStream?.(streamOptions().options)).rejects.toThrow(
      /could not open the realtime connection/,
    );
  });

  test("an upstream that accepts TCP but never completes the upgrade hits the open timeout", async () => {
    const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, open() {} } });
    try {
      const provider = createOpenAICompatTranscribeProvider({
        apiKey: "",
        model: "m",
        endpoint: `http://127.0.0.1:${silent.port}/v1`,
        streamOpenTimeoutMs: 100,
      });
      await expect(provider.openStream?.(streamOptions().options)).rejects.toThrow(
        /could not open the realtime connection/,
      );
    } finally {
      silent.stop(true);
    }
  });

  test("plain ws to a non-loopback host is refused before anything is sent", async () => {
    const provider = createOpenAICompatTranscribeProvider({
      apiKey: "sk-test",
      model: "m",
      endpoint: "http://stt.example.test/v1",
    });
    await expect(provider.openStream?.(streamOptions().options)).rejects.toThrow(
      /could not open the realtime connection/,
    );
  });
});
