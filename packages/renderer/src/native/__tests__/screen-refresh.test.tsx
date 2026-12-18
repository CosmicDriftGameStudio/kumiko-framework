import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { act } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { useScreenRefresh } = await import("../screen-refresh.tsx");

afterEach(cleanup);

type Handle = ReturnType<typeof useScreenRefresh>;

function Harness({
  refetches,
  onHandle,
}: {
  readonly refetches: readonly (() => Promise<void>)[];
  readonly onHandle: (handle: Handle) => void;
}): ReactNode {
  const handle = useScreenRefresh(false);
  onHandle(handle);
  useEffect(() => {
    const leave = refetches.map((refetch) => handle.registry.register(refetch));
    return () => {
      for (const unregister of leave) unregister();
    };
  }, [handle.registry, refetches]);
  return null;
}

describe("pulling a screen down", () => {
  test("a refetch that rejects neither stops the others nor ends the spinner early, and is reported", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    let finishSlow = (): void => {};
    const slow = new Promise<void>((resolve) => {
      finishSlow = resolve;
    });
    const refetches = [
      async (): Promise<void> => {
        throw new Error("offline");
      },
      (): Promise<void> => slow,
    ];
    let handle: Handle | undefined;
    render(<Harness refetches={refetches} onHandle={(made) => (handle = made)} />);
    const refreshing = (): boolean | undefined => handle?.pullToRefresh.props.refreshing;
    let pulled: Promise<void> | undefined;
    act(() => {
      pulled = Promise.resolve(handle?.pullToRefresh.props.onRefresh?.());
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(refreshing()).toBe(true);
    await act(async () => {
      finishSlow();
      await pulled;
    });
    expect(refreshing()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
