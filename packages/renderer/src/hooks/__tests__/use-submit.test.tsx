import { describe, expect, spyOn, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { useSubmit } from "../use-submit.ts";

describe("useSubmit", () => {
  test("is busy while the work runs and shows the error the work returns", async () => {
    let finish: ((failure: string) => void) | undefined;
    const { result } = renderHook(() => useSubmit("unexpected"));
    let done: Promise<void> = Promise.resolve();

    act(() => {
      done = result.current.submit(
        () =>
          new Promise<string>((resolve) => {
            finish = resolve;
          }),
      );
    });
    expect(result.current.submitting).toBe(true);

    await act(async () => {
      finish?.("rejected");
      await done;
    });
    expect(result.current.submitting).toBe(false);
    expect(result.current.error).toBe("rejected");
  });

  test("a throwing work shows the unexpected error, logs the cause and releases", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    const cause = new TypeError("Failed to fetch");
    const { result } = renderHook(() => useSubmit("unexpected"));

    await act(() =>
      result.current.submit(async () => {
        throw cause;
      }),
    );

    expect(result.current.submitting).toBe(false);
    expect(result.current.error).toBe("unexpected");
    expect(logged.mock.calls.at(-1)).toContain(cause);
    logged.mockRestore();
  });

  test("keeps an error the work set itself when it returns null", async () => {
    const { result } = renderHook(() => useSubmit("unexpected"));

    await act(() =>
      result.current.submit(async () => {
        result.current.setError("set by the work");
        return null;
      }),
    );

    expect(result.current.error).toBe("set by the work");
  });
});
