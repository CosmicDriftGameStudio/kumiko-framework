import { describe, expect, mock, test } from "bun:test";
import type { Dispatcher, DispatcherError, WriteResult } from "../headless/index.ts";
import { createFreshSignInChannel, withFreshSignInRetry } from "./fresh-sign-in.tsx";

const refusal: DispatcherError = {
  code: "unprocessable",
  httpStatus: 422,
  i18nKey: "errors.freshSignInRequired",
  message: "Please sign in again.",
  details: { reason: "fresh_sign_in_required" },
};
const otherRefusal: DispatcherError = { ...refusal, i18nKey: "errors.other", details: {} };

type WriteOptions = { readonly requestId?: string };

function dispatcherAnswering(answers: readonly WriteResult[]): {
  readonly dispatcher: Dispatcher;
  readonly requestIds: (string | undefined)[];
} {
  const requestIds: (string | undefined)[] = [];
  let call = 0;
  const dispatcher = {
    write: mock(async (_type: string, _payload: unknown, opts?: WriteOptions) => {
      requestIds.push(opts?.requestId);
      const answer = answers[Math.min(call, answers.length - 1)];
      call += 1;
      return answer;
    }),
    batch: mock(async () => ({ isSuccess: true, results: [] })),
    query: mock(async () => ({ isSuccess: true, data: null })),
    stream: mock(() => () => {}),
    statusStore: {},
    pendingWrites: () => [],
    pendingFiles: () => [],
  } as unknown as Dispatcher;
  return { dispatcher, requestIds };
}

describe("withFreshSignInRetry", () => {
  test("repeats the write exactly once with a new requestId after the person signed in again", async () => {
    const channel = createFreshSignInChannel();
    channel.register(async () => true);
    const { dispatcher, requestIds } = dispatcherAnswering([
      { isSuccess: false, error: refusal },
      { isSuccess: true, data: "saved" },
    ]);

    const result = await withFreshSignInRetry(dispatcher, channel).write(
      "t:w",
      {},
      {
        requestId: "first",
      },
    );

    expect(result).toEqual({ isSuccess: true, data: "saved" });
    expect(requestIds).toHaveLength(2);
    expect(requestIds[0]).toBe("first");
    expect(requestIds[1]).not.toBe("first");
    expect(requestIds[1]).toBeString();
  });

  test("a second refusal after the retry is returned without a third attempt", async () => {
    const channel = createFreshSignInChannel();
    channel.register(async () => true);
    const { dispatcher, requestIds } = dispatcherAnswering([{ isSuccess: false, error: refusal }]);

    const result = await withFreshSignInRetry(dispatcher, channel).write("t:w", {});

    expect(result).toEqual({ isSuccess: false, error: refusal });
    expect(requestIds).toHaveLength(2);
  });

  test("cancel returns the original error and does not repeat", async () => {
    const channel = createFreshSignInChannel();
    channel.register(async () => false);
    const { dispatcher, requestIds } = dispatcherAnswering([{ isSuccess: false, error: refusal }]);

    const result = await withFreshSignInRetry(dispatcher, channel).write("t:w", {});

    expect(result).toEqual({ isSuccess: false, error: refusal });
    expect(requestIds).toHaveLength(1);
  });

  test("without a handler (native) the readable error text arrives unchanged", async () => {
    const { dispatcher, requestIds } = dispatcherAnswering([{ isSuccess: false, error: refusal }]);

    const result = await withFreshSignInRetry(dispatcher, createFreshSignInChannel()).write(
      "t:w",
      {},
    );

    expect(result).toEqual({ isSuccess: false, error: refusal });
    expect(requestIds).toHaveLength(1);
  });

  test("other errors never open the confirmation", async () => {
    const channel = createFreshSignInChannel();
    const handler = mock(async () => true);
    channel.register(handler);
    const { dispatcher } = dispatcherAnswering([{ isSuccess: false, error: otherRefusal }]);

    await withFreshSignInRetry(dispatcher, channel).write("t:w", {});

    expect(handler).not.toHaveBeenCalled();
  });

  test("two writes refused at the same time share one confirmation", async () => {
    const channel = createFreshSignInChannel();
    let finish: (confirmed: boolean) => void = () => {};
    const handler = mock(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    channel.register(handler);
    const { dispatcher, requestIds } = dispatcherAnswering([
      { isSuccess: false, error: refusal },
      { isSuccess: false, error: refusal },
      { isSuccess: true, data: "saved" },
      { isSuccess: true, data: "saved" },
    ]);
    const guarded = withFreshSignInRetry(dispatcher, channel);

    const both = Promise.all([guarded.write("t:a", {}), guarded.write("t:b", {})]);
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    finish(true);
    const results = await both;

    expect(handler).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.isSuccess)).toBe(true);
    expect(requestIds).toHaveLength(4);
  });

  test("a batch is repeated the same way", async () => {
    const channel = createFreshSignInChannel();
    channel.register(async () => true);
    const batch = mock()
      .mockResolvedValueOnce({ isSuccess: false, error: refusal, failedIndex: 0, results: [] })
      .mockResolvedValueOnce({ isSuccess: true, results: [] });
    const { dispatcher } = dispatcherAnswering([]);
    const guarded = withFreshSignInRetry(
      { ...dispatcher, batch } as unknown as Dispatcher,
      channel,
    );

    const result = await guarded.batch([], { requestId: "b1" });

    expect(result.isSuccess).toBe(true);
    expect(batch).toHaveBeenCalledTimes(2);
  });
});
