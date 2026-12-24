import { expect, mock, spyOn, test } from "bun:test";
import { act } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { render } from "../../web/__tests__/test-utils.tsx";
import { ScreenReturnContext, useReloadOnReturn } from "../screen-return.ts";
import { fakeFocus } from "./native-test-utils.tsx";

const { useScreenRefresh } = await import("../screen-refresh.tsx");

type Handle = ReturnType<typeof useScreenRefresh>;
type Refetch = () => Promise<void>;

let handle: Handle | undefined;
function Pulled({ refetches }: { readonly refetches: readonly Refetch[] }): ReactNode {
  const made = useScreenRefresh(false);
  handle = made;
  useEffect(() => {
    const leave = refetches.map((refetch) => made.registry.register(refetch));
    return () => {
      for (const unregister of leave) unregister();
    };
  }, [made.registry, refetches]);
  return null;
}

test("a failing refetch stops no other, keeps the spinner to the end and is reported", async () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const slow = Promise.withResolvers<void>();
  render(<Pulled refetches={[() => Promise.reject(new Error("offline")), () => slow.promise]} />);
  const refreshing = () => handle?.pullToRefresh.props.refreshing;
  await act(async () => void handle?.pullToRefresh.props.onRefresh?.());
  expect(refreshing()).toBe(true);
  await act(async () => slow.resolve());
  expect(refreshing()).toBe(false);
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
});

function ReloadOnReturn({ reload }: { readonly reload: Refetch }): null {
  useReloadOnReturn(reload);
  return null;
}

test("the first focus only arrives; a return reloads with the newest reload", () => {
  const { onReturn, emit } = fakeFocus();
  const first = mock(async () => {});
  const second = mock(async () => {});
  const covered = (reload: Refetch) => (
    <ScreenReturnContext value={onReturn}>
      <ReloadOnReturn reload={reload} />
    </ScreenReturnContext>
  );
  const view = render(covered(first));
  emit("focus");
  expect(first).not.toHaveBeenCalled();
  emit("blur");
  view.rerender(covered(second));
  emit("focus");
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
});
