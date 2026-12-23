// A dedicated worker runs the SSE-broadcast consumer, so its signals must cross Redis to the
// SSE clients of the API process. The API and the worker are two separately booted apps that
// share Postgres + Redis, like the two deployments in production.

import { describe, expect, test } from "bun:test";
import { createInMemorySearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import { type SseFrame, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { SEARCH_INDEXED_EVENT_TYPE } from "@cosmicdrift/kumiko-types/search-indexed-event-type";
import { makeDispatchSystemWrite } from "../extra-routes-deps.ts";
import type { RunWorkerAppOptions } from "../run-worker-app.ts";
import { bootSuite, noteEntity, noteFeature, sseFramesAfter, TENANT_ID } from "./boot-stage.ts";

const suite = bootSuite({ entities: [noteEntity] });

const ownChannelPrefix = () => ({
  KUMIKO_REDIS_CHANNEL_PREFIX: `worker-sse-${crypto.randomUUID()}`,
});

/** Frames an SSE client of the API reads while the worker creates notes. */
async function apiFramesOfWorkerWrites(
  env: Record<string, string>,
  workerOptions: Partial<RunWorkerAppOptions> & { env?: Record<string, string> },
  until?: (frame: SseFrame) => boolean,
): Promise<readonly SseFrame[]> {
  const api = await suite.bootProd({
    features: [noteFeature],
    env,
    runSingleInstance: false,
    allowPlaintextPii: "test: SSE fanout focus, not PII crypto",
    jobs: { queueNamePrefix: testRunQueueNamePrefix("test-worker-sse-api") },
  });
  const worker = await suite.bootWorker({
    features: [noteFeature],
    jobs: { queueNamePrefix: testRunQueueNamePrefix("test-worker-sse") },
    ...workerOptions,
  });
  const createNoteOnWorker = async () => {
    const result = await makeDispatchSystemWrite(worker.entrypoint.dispatcher)({
      handlerQn: "note-probe:write:note:create",
      payload: { title: "written by the worker" },
      tenantId: TENANT_ID,
    });
    expect(result.isSuccess).toBe(true);
  };
  return sseFramesAfter(api, createNoteOnWorker, until);
}

describe("worker -> API SSE fanout over Redis", () => {
  test("worker env from process.env: a worker write reaches an API SSE client", async () => {
    const env = ownChannelPrefix();
    const frames = await withEnv(env, () => apiFramesOfWorkerWrites(env, {}));
    expect(frames.length).toBeGreaterThan(0);
  });

  test("worker env only via envSource: a worker write reaches an API SSE client", async () => {
    const env = ownChannelPrefix();
    expect((await apiFramesOfWorkerWrites(env, { env })).length).toBeGreaterThan(0);
  });

  test("with a search adapter it sends search.indexed once the index holds the write", async () => {
    const env = ownChannelPrefix();
    const frames = await apiFramesOfWorkerWrites(
      env,
      { env, extraContext: { searchAdapter: createInMemorySearchAdapter() } },
      (frame) => frame.data.includes(`"eventType":"${SEARCH_INDEXED_EVENT_TYPE}"`),
    );

    const signal = frames.at(-1);
    expect(signal?.event).toBe("note");
    expect(JSON.parse(signal?.data ?? "{}")).toMatchObject({
      aggregateType: "note",
      eventType: SEARCH_INDEXED_EVENT_TYPE,
    });
  });
});
