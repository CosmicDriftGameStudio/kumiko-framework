// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// An origin the operator allowed is reachable and nothing else is: a redirect to a second local
// server and a direct call to it both fail, and the second server never sees a request. The
// loopback opt-in stays off, so only KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS opens the first server.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  withAllowedPrivateEndpoints,
  withLoopbackOptIn,
} from "@cosmicdrift/kumiko-ai-foundation/testing";
import { createOpenAICompatProvider } from "../openai-compat.ts";
import { minimalChatRequest } from "./mock-fetch.ts";

let restoreLoopbackOptIn: () => void;
let restoreAllowed: () => void;
let allowedServer: ReturnType<typeof Bun.serve>;
let otherServer: ReturnType<typeof Bun.serve>;
let allowedSeen = 0;
let otherSeen = 0;

beforeAll(() => {
  otherServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      otherSeen += 1;
      return Response.json({ choices: [{ message: { content: "other" } }] });
    },
  });
  allowedServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      allowedSeen += 1;
      if (new URL(request.url).pathname.startsWith("/v1/redirect")) {
        return new Response(null, {
          status: 307,
          headers: { location: `http://127.0.0.1:${otherServer.port}/v1/chat/completions` },
        });
      }
      return Response.json({ choices: [{ message: { content: "reached" } }] });
    },
  });
  restoreLoopbackOptIn = withLoopbackOptIn(undefined);
  restoreAllowed = withAllowedPrivateEndpoints(`http://127.0.0.1:${allowedServer.port}`);
});

afterEach(() => {
  allowedSeen = 0;
  otherSeen = 0;
});

afterAll(async () => {
  restoreAllowed();
  restoreLoopbackOptIn();
  await allowedServer.stop(true);
  await otherServer.stop(true);
});

const chatAgainst = (endpoint: string) =>
  createOpenAICompatProvider({ apiKey: "sk-test", model: "mistral", endpoint })
    .chat(minimalChatRequest)
    .then(
      (response) => ({ response, error: undefined }),
      (error: unknown) => ({ response: undefined, error }),
    );

describe("operator-allowed private endpoint", () => {
  test("chat reaches the allowed server", async () => {
    const { response, error } = await chatAgainst(`http://127.0.0.1:${allowedServer.port}/v1`);
    expect(error).toBeUndefined();
    expect(response?.text).toBe("reached");
    expect(allowedSeen).toBe(1);
  });

  test("a redirect from the allowed server to another origin is refused", async () => {
    const { error } = await chatAgainst(`http://127.0.0.1:${allowedServer.port}/v1/redirect`);
    expect(error).toBeInstanceOf(Error);
    expect(otherSeen).toBe(0);
  });

  test("a direct chat against the other server is refused", async () => {
    const { error } = await chatAgainst(`http://127.0.0.1:${otherServer.port}/v1`);
    expect(error).toBeInstanceOf(Error);
    expect(otherSeen).toBe(0);
  });
});
