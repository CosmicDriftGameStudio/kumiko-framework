// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Transcription under EU/ZDR goes through OpenRouter's JSON endpoint with `provider` forced to
// zdr + data_collection deny, never through multipart or the realtime socket. A real HTTP stub
// stands in for the allow-listed EU endpoint.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { AiFoundationReasons } from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { MODEL_PROFILE_ENTITY_NAME } from "../model-profile.ts";
import {
  adminOf,
  CREATE,
  OPEN_STREAM,
  reasonOf,
  setupEuZdrStack,
  TRANSCRIBE,
  userOf,
} from "./eu-zdr-stack.ts";

const CREATE_PROFILE = `ai-provider-openai-compat:write:${MODEL_PROFILE_ENTITY_NAME}:create`;
const CONNECTION_KEY = "ai-foundation:config:transcription-connection";
const MODEL_KEY = "ai-foundation:config:transcription-model";
const STT_MODEL = "vendor/stt-model";
const API_KEY = "sk-eu-stub";
const AUDIO = new Uint8Array([1, 2, 3, 250, 251]);

type StubRequest = {
  readonly method: string;
  readonly upgrade: string | null;
  readonly path: string;
  readonly authorization: string | null;
  readonly contentType: string | null;
  readonly body: unknown;
};

const LISTED_STT_ID = "mistralai/voxtral-mini-transcribe";
const LISTED_STT = {
  id: LISTED_STT_ID,
  architecture: { input_modalities: ["audio"], output_modalities: ["transcription"] },
};
const LISTED_CHAT = {
  id: "vendor/chat-model",
  architecture: { input_modalities: ["text"], output_modalities: ["text"] },
};

const received: StubRequest[] = [];
// Resolving the model also lists the connection's models (GET); only what carries audio matters.
const audioRequests = () => received.filter((request) => request.method !== "GET");
const upgradeRequests = () => received.filter((request) => request.upgrade !== null);
const stub = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    received.push({
      method: request.method,
      upgrade: request.headers.get("upgrade"),
      path: new URL(request.url).pathname,
      authorization: request.headers.get("authorization"),
      contentType: request.headers.get("content-type"),
      body: await request.json().catch(() => undefined),
    });
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname.endsWith("/models")) {
      return Response.json({
        data:
          url.searchParams.get("output_modalities") === "transcription"
            ? [LISTED_STT]
            : [LISTED_CHAT],
      });
    }
    return Response.json({ text: "hello from the stub" });
  },
});
const stubOrigin = `http://127.0.0.1:${stub.port}`;

let stack: TestStack;
useLoopbackEndpointOptIn();

beforeAll(async () => {
  stack = await setupEuZdrStack({ euZdrEndpoints: [stubOrigin], enforceEuZdr: true });
});

afterAll(async () => {
  await stack.cleanup();
  await stub.stop(true);
});

beforeEach(() => {
  received.length = 0;
});

async function prepareTenant(
  tenant: number,
  profile: { readonly streaming: boolean } | undefined,
  model: string = STT_MODEL,
): Promise<void> {
  const connection = await stack.http.writeOk<{ id: string }>(
    CREATE,
    {
      name: "EU stub",
      kind: "openai-compatible",
      endpoint: `${stubOrigin}/api/v1`,
      apiKey: API_KEY,
      providerRouting: {
        zdr: false,
        order: ["somebody"],
        only: ["somebody"],
        allow_fallbacks: true,
      },
    },
    adminOf(tenant),
  );
  if (profile !== undefined) {
    await stack.http.writeOk(
      CREATE_PROFILE,
      { modality: "transcription", model, audioInputMimeTypes: ["audio/webm"], ...profile },
      adminOf(tenant),
    );
  }
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: CONNECTION_KEY, value: connection.id },
    adminOf(tenant),
  );
  await stack.http.writeOk(ConfigHandlers.set, { key: MODEL_KEY, value: model }, adminOf(tenant));
}

describe("transcription under enforceEuZdr", () => {
  test("posts JSON to /audio/transcriptions with exactly zdr and data_collection deny", async () => {
    await prepareTenant(1, { streaming: false });
    const answer = await stack.http.writeOk<{ text: string }>(
      TRANSCRIBE,
      {
        audioBase64: Buffer.from(AUDIO).toString("base64"),
        mimeType: "audio/webm;codecs=opus",
        language: "de-DE",
      },
      userOf(1),
    );
    expect(answer.text).toBe("hello from the stub");
    expect(audioRequests()).toHaveLength(1);
    const [request] = audioRequests();
    expect(request?.path).toBe("/api/v1/audio/transcriptions");
    expect(request?.authorization).toBe(`Bearer ${API_KEY}`);
    expect(request?.contentType).toBe("application/json");
    const body = z
      .looseObject({
        model: z.string(),
        input_audio: z.looseObject({ data: z.string(), format: z.string() }),
        provider: z.unknown(),
        language: z.string(),
      })
      .parse(request?.body);
    expect(body.model).toBe(STT_MODEL);
    expect(body.input_audio.format).toBe("webm");
    expect(body.input_audio.data).toBe(Buffer.from(AUDIO).toString("base64"));
    expect(body.language).toBe("de");
    expect(body.provider).toEqual({ zdr: true, data_collection: "deny" });
  });

  test("a listed model without any profile transcribes through the JSON path too", async () => {
    await prepareTenant(3, undefined, LISTED_STT_ID);
    const answer = await stack.http.writeOk<{ text: string }>(
      TRANSCRIBE,
      { audioBase64: Buffer.from(AUDIO).toString("base64"), mimeType: "audio/webm" },
      userOf(3),
    );
    expect(answer.text).toBe("hello from the stub");
    const [request] = audioRequests();
    expect(audioRequests()).toHaveLength(1);
    expect(request?.path).toBe("/api/v1/audio/transcriptions");
    expect(request?.authorization).toBe(`Bearer ${API_KEY}`);
    expect(request?.contentType).toBe("application/json");
    expect(request?.body).toMatchObject({ model: LISTED_STT_ID });
    expect(z.looseObject({ provider: z.unknown() }).parse(request?.body).provider).toEqual({
      zdr: true,
      data_collection: "deny",
    });
  });

  test("a profile with streaming enabled opens no realtime socket and no audio request", async () => {
    await prepareTenant(2, { streaming: true });
    const err = await stack.http.writeErr(OPEN_STREAM, {}, userOf(2));
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.streamingNotSupported);
    expect(audioRequests()).toHaveLength(0);
    expect(upgradeRequests()).toHaveLength(0);
  });
});
