import { describe, expect, test } from "bun:test";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createMockDispatcher, type MockQueryHandler } from "../../testing.ts";
import { type AiTextActionState, useAiTextAction, useCompletion } from "../use-ai-text.ts";

function renderWithQuery<T>(hook: () => T, query: MockQueryHandler) {
  const dispatcher = createMockDispatcher({ query });
  return renderHook(hook, {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
    ),
  });
}

const textReply = (text: string) => ({
  isSuccess: true as const,
  data: { type: "text" as const, text, usage: { inputTokens: 1, outputTokens: 1 } },
});

const failure = (code: string, httpStatus: number, message: string, i18nKey: string) => ({
  isSuccess: false as const,
  error: { code, httpStatus, message, i18nKey },
});

const payloadText = (payload: unknown) => (payload as { text: string }).text;

describe("useAiTextAction", () => {
  test("success → state='success', result carries the text", async () => {
    const { result } = renderWithQuery(useAiTextAction, async (_type, payload) =>
      textReply(`echo:${payloadText(payload)}`),
    );

    expect(result.current.state).toBe("idle");
    await act(async () => {
      await result.current.run({ mode: "correct", text: "hi" });
    });

    expect(result.current.state).toBe("success");
    expect(result.current.result).toEqual(textReply("echo:hi").data);
    expect(result.current.error).toBeNull();
  });

  test.each<[string, AiTextActionState, "correct" | "complete", ReturnType<typeof failure>]>([
    [
      "cap_exceeded",
      "cap-exceeded",
      "correct",
      failure("cap_exceeded", 403, "capped", "errors.cap"),
    ],
    [
      "feature_disabled",
      "unavailable",
      "complete",
      failure("feature_disabled", 403, "off", "errors.disabled"),
    ],
  ])("%s error → state='%s'", async (code, state, mode, reply) => {
    const { result } = renderWithQuery(useAiTextAction, async () => reply);

    await act(async () => {
      await result.current.run({ mode, text: "hi" });
    });

    expect(result.current.state).toBe(state);
    expect(result.current.error?.code).toBe(code);
  });

  test("reset clears state/result/error back to idle", async () => {
    const { result } = renderWithQuery(useAiTextAction, async () =>
      failure("conflict", 409, "boom", "errors.conflict"),
    );
    await act(async () => {
      await result.current.run({ mode: "correct", text: "hi" });
    });
    expect(result.current.state).toBe("error");

    act(() => result.current.reset());
    expect(result.current.state).toBe("idle");
    expect(result.current.error).toBeNull();
    expect(result.current.result).toBeNull();
  });
});

function renderCompletion(debounceMs: number) {
  let calls = 0;
  const view = renderWithQuery(
    () => useCompletion(debounceMs),
    async (_type, payload) => {
      calls++;
      return textReply(`suggestion for "${payloadText(payload)}"`);
    },
  );
  return { ...view, calls: () => calls };
}

describe("useCompletion", () => {
  test("debounces requestCompletion — only the last call within the window fires", async () => {
    const { result, calls } = renderCompletion(20);

    act(() => {
      result.current.requestCompletion("a");
      result.current.requestCompletion("ab");
      result.current.requestCompletion("abc");
    });

    await waitFor(() => expect(result.current.suggestion).not.toBeNull(), { timeout: 1000 });

    expect(calls()).toBe(1);
    expect(result.current.suggestion).toBe('suggestion for "abc"');
  });

  test("empty text resets immediately without a request", async () => {
    const { result, calls } = renderCompletion(10);

    act(() => result.current.requestCompletion(""));
    // Past the 10ms debounce: a stray completion call would have landed.
    await sleep(30);

    expect(calls()).toBe(0);
    expect(result.current.suggestion).toBeNull();
  });

  test("clear cancels a pending debounce and resets the suggestion", async () => {
    const { result, calls } = renderCompletion(30);

    act(() => result.current.requestCompletion("hello"));
    act(() => result.current.clear());
    // Past the 30ms debounce: a cancelled completion must not fire.
    await sleep(60);

    expect(calls()).toBe(0);
    expect(result.current.suggestion).toBeNull();
  });
});
