import { describe, expect, mock, spyOn, test } from "bun:test";
import { fireEvent, renderHook } from "@testing-library/react";
import { useKeyDown } from "../use-key-down.ts";

describe("useKeyDown", () => {
  test("calls the handler with the pressed key", () => {
    const handler = mock((_event: KeyboardEvent) => {});
    renderHook(() => useKeyDown(handler));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[0].key).toBe("Escape");
  });

  test("enabled false listens to nothing, turning it on starts listening", () => {
    const handler = mock((_event: KeyboardEvent) => {});
    const { rerender } = renderHook(({ enabled }) => useKeyDown(handler, { enabled }), {
      initialProps: { enabled: false },
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(handler).not.toHaveBeenCalled();
    rerender({ enabled: true });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("unmounting removes the listener", () => {
    const handler = mock((_event: KeyboardEvent) => {});
    const { unmount } = renderHook(() => useKeyDown(handler));
    unmount();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(handler).not.toHaveBeenCalled();
  });

  test("a new handler runs without a new registration", () => {
    const first = mock((_event: KeyboardEvent) => {});
    const second = mock((_event: KeyboardEvent) => {});
    const add = spyOn(window, "addEventListener");
    const { rerender } = renderHook(({ handler }) => useKeyDown(handler), {
      initialProps: { handler: first },
    });
    const registrations = add.mock.calls.filter(([type]) => type === "keydown").length;
    rerender({ handler: second });
    fireEvent.keyDown(window, { key: "a" });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(add.mock.calls.filter(([type]) => type === "keydown").length).toBe(registrations);
    add.mockRestore();
  });
});
