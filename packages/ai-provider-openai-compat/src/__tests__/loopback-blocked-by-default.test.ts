// No opt-in file on purpose: this suite pins the secure default, so a local server must never be
// reached while KUMIKO_AI_ALLOW_LOOPBACK_ENDPOINTS is unset.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { withLoopbackOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { createOpenAICompatProvider } from "../openai-compat.ts";
import { minimalChatRequest } from "./mock-fetch.ts";

let restoreLoopbackOptIn: () => void;
let requestsSeen = 0;
let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  restoreLoopbackOptIn = withLoopbackOptIn(undefined);
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      requestsSeen += 1;
      return Response.json({ choices: [{ message: { content: "reached" } }] });
    },
  });
});

afterEach(() => {
  requestsSeen = 0;
});

afterAll(async () => {
  await server.stop(true);
  restoreLoopbackOptIn();
});

describe("loopback endpoint without the opt-in", () => {
  test("chat fails at request time and the local server sees no request", async () => {
    const provider = createOpenAICompatProvider({
      apiKey: "sk-test",
      model: "mistral",
      endpoint: `http://127.0.0.1:${server.port}/v1`,
    });

    const error = await provider.chat(minimalChatRequest).then(
      () => undefined,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(Error);
    expect(requestsSeen).toBe(0);
  });
});
