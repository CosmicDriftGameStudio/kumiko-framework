// Shared fetch-mock for HTTP-contract tests. Captures every request
// (URL, normalized headers, parsed JSON body) and answers with the
// provided responder. Always restore() in afterEach — fetch is global.

import type { ChatRequest } from "@cosmicdrift/kumiko-ai-foundation";

export type CapturedRequest = {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
};

export type FetchMock = {
  readonly captured: CapturedRequest[];
  restore(): void;
};

export function installFetchMock(
  respond: (req: CapturedRequest) => Response | Promise<Response>,
): FetchMock {
  const original = globalThis.fetch;
  const captured: CapturedRequest[] = [];
  const mocked = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const req: CapturedRequest = { url: String(input), headers, body };
    captured.push(req);
    return respond(req);
  };
  globalThis.fetch = mocked as typeof fetch; // @cast-boundary global fetch swap for tests
  return {
    captured,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

export function okCompletion(text = "ok"): Response {
  return Response.json({
    choices: [{ message: { content: text }, finish_reason: "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 1 },
  });
}

export const minimalChatRequest: ChatRequest = {
  cacheable: [],
  messages: [{ role: "user", content: "hi" }],
};
