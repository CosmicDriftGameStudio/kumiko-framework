import { afterEach, beforeEach, expect, mock } from "bun:test";

export type FetchAnswer = (path: string, init?: RequestInit) => Response | Promise<Response>;

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

export function emptyResponse(status: number): () => Response {
  return () => new Response(null, { status });
}

export function networkFailure(): never {
  throw new TypeError("Failed to fetch");
}

/** Answers every fetch until the next call or the end of the test; returns the recording mock. */
export function answerWith(respond: FetchAnswer = emptyResponse(200)) {
  const fetchMock = mock(async (input: RequestInfo | URL, init?: RequestInit) =>
    respond(String(input), init),
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

export type SentRequest = { readonly path: string; readonly body: Record<string, unknown> };

export function sentRequests(fetchMock: ReturnType<typeof answerWith>): SentRequest[] {
  return fetchMock.mock.calls.map(([input, init]) => ({
    path: String(input),
    body: JSON.parse(String(init?.body ?? "{}")),
  }));
}

/** Matches the options of a JSON post with exactly this body; `headers` may name further ones. */
export function postOf(body: object, headers: Record<string, unknown> = {}) {
  return expect.objectContaining({
    method: "POST",
    credentials: "same-origin",
    headers: expect.objectContaining({ "Content-Type": "application/json", ...headers }),
    body: JSON.stringify(body),
  });
}

/** A server rejection; the screens translate the reason from the details, not the code. */
export function rejection(reason: string): () => Response {
  const error = { code: "unprocessable", details: { reason } };
  return () => jsonResponse({ isSuccess: false, error }, 422);
}

/** Answers fetch with 200 by default and restores the pristine global after each test. */
export function installFetchMock(): void {
  const pristine = globalThis.fetch;
  beforeEach(() => {
    answerWith();
  });
  afterEach(() => {
    globalThis.fetch = pristine;
  });
}
