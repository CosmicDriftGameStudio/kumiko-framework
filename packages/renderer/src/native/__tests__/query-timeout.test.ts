import { describe, expect, test } from "bun:test";
import { createLiveDispatcher } from "../../live/index.ts";
import { withQueryTimeout } from "../query-timeout.ts";

// Holds every request until its signal aborts, like a server that never answers.
function hangingFetch(seen: string[]): (input: string, init?: RequestInit) => Promise<Response> {
  return (input, init) => {
    seen.push(input);
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("The operation was aborted.", "AbortError")),
      );
    });
  };
}

function manualWait(): {
  readonly wait: (run: () => void, ms: number) => () => void;
  readonly fire: () => void;
  readonly delays: number[];
} {
  const pending: (() => void)[] = [];
  const delays: number[] = [];
  return {
    delays,
    wait: (run, ms) => {
      pending.push(run);
      delays.push(ms);
      return () => {
        const index = pending.indexOf(run);
        if (index >= 0) pending.splice(index, 1);
      };
    },
    fire: () => {
      for (const run of pending.splice(0)) run();
    },
  };
}

describe("withQueryTimeout", () => {
  test("a hanging query ends as a network error after 20 s, not as a cancel", async () => {
    const timer = manualWait();
    const dispatcher = createLiveDispatcher({
      baseUrl: "https://example.test",
      fetch: withQueryTimeout(hangingFetch([]), { wait: timer.wait }),
    });
    const result = dispatcher.query("demo:query:list", {});
    await Promise.resolve();
    expect(timer.delays).toEqual([20_000]);
    timer.fire();
    const settled = await result;
    expect(settled.isSuccess).toBe(false);
    expect(settled.isSuccess ? undefined : settled.error.code).toBe("network_error");
  });

  test("writes, batches and the stream get no time limit", async () => {
    const timer = manualWait();
    const seen: string[] = [];
    const send = withQueryTimeout(hangingFetch(seen), { wait: timer.wait });
    for (const path of ["/api/write", "/api/batch", "/api/stream", "/api/files/upload"]) {
      void send(`https://example.test${path}`, {});
    }
    expect(seen).toHaveLength(4);
    expect(timer.delays).toEqual([]);
  });

  test("the caller's own abort still cancels the query", async () => {
    const timer = manualWait();
    const controller = new AbortController();
    const send = withQueryTimeout(hangingFetch([]), { wait: timer.wait });
    const pending = send("https://example.test/api/query-batch", { signal: controller.signal });
    controller.abort();
    const error: unknown = await pending.catch((caught: unknown) => caught);
    expect(error instanceof DOMException && error.name).toBe("AbortError");
  });

  test("an answered query clears its timer", async () => {
    const timer = manualWait();
    const send = withQueryTimeout(async () => new Response("{}"), { wait: timer.wait });
    await send("https://example.test/api/query", {});
    timer.fire();
    expect(timer.delays).toEqual([20_000]);
  });
});
